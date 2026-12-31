import type { TimerHandle } from "./clock.ts";
import { Connection, type ConnectionEvents, type WebSocketConstructor } from "./connection.ts";
import { STATES } from "./constants.ts";
import { TypedEmitter } from "./emitter.ts";
import { toError, WebSocketClientError } from "./errors.ts";
import { Heartbeat } from "./heartbeat.ts";
import { HandlerSlot } from "./legacy.ts";
import { type ResolvedOptions, resolveOptions, type WebSocketClientOptions } from "./options.ts";
import { OutgoingQueue } from "./queue.ts";
import { type ConnectionState, connectionOf, type InternalState, isAlive, toPublicState } from "./state.ts";
import { constantBackoff, exponentialBackoff } from "./strategies/backoff.ts";
import { jsonCodec, type OutgoingPayload, rawCodec, snapshotPayload } from "./strategies/codec.ts";
import { checkNumber, MAX_DELAY } from "./validate.ts";

export type EventHandler = (event: Event) => void;
// biome-ignore lint/suspicious/noExplicitAny: legacy handler signature; use `client.on("message")` for typed data.
export type MessageHandler = (message: any, event: MessageEvent) => void;
export type CloseHandler = (event: CloseEvent) => void;
export type ErrorHandler = (event: Event) => void;

/**
 * Called before every attempt, so each one can get a different URL (for example with a fresh token).
 * If it throws or rejects, the attempt has failed and the next one follows after the backoff.
 */
export type UrlProvider = () => string | PromiseLike<string>;

export interface ClientEvents<In = unknown> {
	open: Event;
	message: { data: In; event: MessageEvent };
	/** An incoming message the codec rejected (code `DECODE`). It is dropped; the connection stays open. */
	messageerror: { error: WebSocketClientError; event: MessageEvent };
	close: CloseEvent;
	error: Event;
	statechange: { prev: ConnectionState; next: ConnectionState };
	reconnecting: { attempt: number; delay: number };
	reconnectfailed: { attempts: number };
}

export interface ConnectOptions {
	/** Stop waiting for this attempt (the connection itself is not cancelled; use `close()`). */
	signal?: AbortSignal;
}

export interface SendAsyncOptions {
	/** Reject after this many ms; `0` or `Infinity` = no timeout. Default `10000`. */
	timeout?: number;
	/** Abort while the message is still queued. */
	signal?: AbortSignal;
}

interface Waiter {
	resolve: () => void;
	reject: (error: Error) => void;
	cleanup?: () => void;
}

const SOCKET_OPEN = 1;

/** Reports a socket that was replaced before its own close event. It has no `target`. */
function syntheticCloseEvent(code: number, reason: string): CloseEvent {
	const init = { code, reason, wasClean: false };
	// Node.js only has a global CloseEvent from version 23.
	return typeof CloseEvent === "function"
		? new CloseEvent("close", init)
		: ({ type: "close", target: null, ...init } as CloseEvent);
}

/** The time between two `close()`-like events in which messages are accepted; see `endSession()`. */
interface Session {
	/** Why messages accepted in it were dropped. */
	ended?: Error;
}

function closedByClientError() {
	return new WebSocketClientError("CLOSED_BY_CLIENT", "Connection closed by client");
}

/**
 * WebSocket client with automatic reconnect, buffering and heartbeat.
 *
 * Internally an explicit state machine (`idle → connecting → open → waiting → … → closed`);
 * every state owns exactly the resources (socket, timer) that exist in it.
 */
export class WebSocketClient<In = unknown, Out = unknown> {
	static readonly WebSocketClientError = WebSocketClientError;
	static readonly exponentialBackoff = exponentialBackoff;
	static readonly constantBackoff = constantBackoff;
	static readonly jsonCodec = jsonCodec;
	static readonly rawCodec = rawCodec;

	/** The given URL. With a function: its latest result, or `""` before the first one. */
	readonly url: string;
	readonly protocols?: string | string[];
	readonly options: ResolvedOptions<In, Out>;

	private readonly urlProvider: UrlProvider | undefined;
	private current: InternalState = { kind: "idle" };
	private lastSocket: WebSocket | undefined;
	private openWaiters: Waiter[] = [];
	private session: Session = {};
	private readonly emitter: TypedEmitter<ClientEvents<In>>;
	private readonly queue: OutgoingQueue;
	private readonly heartbeat: Heartbeat;

	private readonly connectionEvents: ConnectionEvents = {
		open: (connection, event) => this.handleOpen(connection, event),
		message: (connection, event) => this.handleMessage(connection, event),
		error: (connection, event) => this.handleError(connection, event),
		close: (connection, event) => this.handleClose(connection, event),
	};

	constructor(url: string | UrlProvider, protocols?: string | string[], options?: WebSocketClientOptions<In, Out>) {
		if (typeof url === "function") this.urlProvider = url;
		this.url = typeof url === "function" ? "" : url;
		// `null` and `""` are placeholders for "none" in plain JavaScript, as in 0.0.15.
		if (protocols) this.protocols = protocols;
		this.options = resolveOptions(options ?? {});

		const { clock, logger, debug, maxQueueSize, heartbeatInterval, heartbeatTimeout, pingMessage } = this.options;
		this.emitter = new TypedEmitter((error, type) =>
			logger.error(`[WebSocketClient] "${String(type)}" listener threw:`, error),
		);
		// As the first listener, so the log has the order of the events.
		if (debug) {
			// The result of a function is likely to contain a token.
			const name = this.urlProvider ? "url()" : this.url;
			this.on("statechange", ({ prev, next }) => logger.debug(`[WebSocketClient ${name}] ${prev.kind} → ${next.kind}`));
		}
		this.queue = new OutgoingQueue(maxQueueSize, clock);
		this.heartbeat = new Heartbeat(
			{
				interval: heartbeatInterval,
				timeout: heartbeatTimeout,
				ping: !pingMessage ? undefined : typeof pingMessage === "function" ? pingMessage : () => pingMessage,
			},
			clock,
			{ sendPing: (ping) => this.sendPing(ping), onTimeout: () => this.handleHeartbeatTimeout() },
		);
	}

	// ── Events ────────────────────────────────────────────────────────────────

	/** Subscribe to an event; returns an unsubscribe function. */
	on<K extends keyof ClientEvents<In>>(type: K, listener: (payload: ClientEvents<In>[K]) => void): () => void {
		return this.emitter.on(type, listener);
	}

	once<K extends keyof ClientEvents<In>>(type: K, listener: (payload: ClientEvents<In>[K]) => void): () => void {
		return this.emitter.once(type, listener);
	}

	off<K extends keyof ClientEvents<In>>(type: K, listener: (payload: ClientEvents<In>[K]) => void): void {
		this.emitter.off(type, listener);
	}

	// ── State ─────────────────────────────────────────────────────────────────

	get state(): ConnectionState {
		return toPublicState(this.current);
	}

	/**
	 * The current socket, or the last one once disconnected. With a custom `WebSocketImpl` it is an
	 * instance of that class, so only the members of `WebSocketLike` are certain to exist.
	 */
	get webSocket(): WebSocket | undefined {
		return connectionOf(this.current)?.socket ?? this.lastSocket;
	}

	/**
	 * Reconnect attempt that is scheduled or in progress; 0 for the initial / manual attempt, while
	 * open and once closed. To detect giving up, use `on("reconnectfailed")` or `state.reason`.
	 */
	get retryNumber(): number {
		const { state } = this;
		return state.kind === "connecting" || state.kind === "waiting" ? state.attempt : 0;
	}

	isConnected(): boolean {
		return this.current.kind === "open";
	}

	isConnecting(): boolean {
		return this.state.kind === "connecting";
	}

	getQueueSize(): number {
		return this.queue.size;
	}

	getCurrentState(): (typeof STATES)[keyof typeof STATES] | null {
		const socket = this.webSocket;
		return socket ? (STATES[socket.readyState as keyof typeof STATES] ?? null) : null;
	}

	/** `"blob"` or `"arraybuffer"`, unless a custom `WebSocketImpl` supports more (`ws`: `"nodebuffer"`). */
	getBinaryType(): string | null {
		return this.webSocket?.binaryType ?? null;
	}

	getBufferedAmount(): number | null {
		return this.webSocket?.bufferedAmount ?? null;
	}

	getExtensions(): string | null {
		return this.webSocket?.extensions ?? null;
	}

	getProtocol(): string | null {
		return this.webSocket?.protocol ?? null;
	}

	getUrl(): string | null {
		return this.webSocket?.url ?? null;
	}

	// ── Lifecycle ─────────────────────────────────────────────────────────────

	/**
	 * Open the connection. Resolves on open; rejects if this attempt fails (reconnects continue
	 * in the background). Joins an attempt in progress; resolves immediately when already open.
	 * Called while a `close()` is still in progress, it replaces that socket at once and reports
	 * a synthetic `close` with the code and reason given to `close()`.
	 * Ignoring the promise never causes an unhandled rejection.
	 */
	connect(options: ConnectOptions = {}): Promise<void> {
		const { current } = this;
		// The connection was just lost and `reconnectPolicy` or `backoff` is running: it counts as disconnected.
		const alive = isAlive(current);
		if (current.kind === "open" && alive) return Promise.resolve();
		const opened = this.waitForOpen(options.signal);
		if (current.kind === "closing") this.replaceConnection();
		else if (!alive) this.startAttempt(0);
		return opened;
	}

	/**
	 * Close without reconnecting. Buffered messages are dropped and pending `sendAsync()` /
	 * `connect()` promises reject with `CLOSED_BY_CLIENT`. `connect()` may be called again later.
	 */
	close(code?: number, reason?: string): void;
	/** @deprecated `close(true)` → `restart()`, `close(false, code, reason)` → `close(code, reason)`. */
	close(reconnect: boolean, code?: number, reason?: string): void;
	close(first?: boolean | number, second?: number | string, third?: string): void {
		if (typeof first === "boolean") {
			if (first) this.restart();
			else this.closeGracefully(second as number | undefined, third);
			return;
		}
		this.closeGracefully(first, second as string | undefined);
	}

	/**
	 * `close()`, then wait for the close event (at most `timeout` ms; `Infinity` = no limit). After the
	 * timeout the socket is still closing: only the waiting ends.
	 */
	async shutdown(timeout = 5000): Promise<void> {
		const connection = connectionOf(this.current);
		this.closeGracefully();
		checkNumber("timeout", timeout);
		if (!connection || connectionOf(this.current) !== connection) return;
		const { clock } = this.options;
		await new Promise<void>((resolve) => {
			const finish = () => {
				if (timer !== undefined) clock.clearTimeout(timer);
				connection.closeWaiters.delete(finish);
				resolve();
			};
			const timer =
				timeout === Number.POSITIVE_INFINITY ? undefined : clock.setTimeout(finish, Math.min(timeout, MAX_DELAY));
			connection.closeWaiters.add(finish);
		});
	}

	/**
	 * Replace the socket and connect again immediately. Listeners get a synthetic `close` for the
	 * replaced socket: code 1000, reason "Client restart", or the code and reason given to
	 * `close()` if the socket was already being closed.
	 */
	restart(): void {
		this.replaceConnection(syntheticCloseEvent(1000, "Client restart"));
	}

	// ── Sending ───────────────────────────────────────────────────────────────

	/**
	 * Send now, or buffer until the next open. The message is encoded right away, online or not.
	 * Returns `true` if sent or buffered, `false` if dropped (unserializable, queue full, socket
	 * error, after `close()`, or once the client has stopped reconnecting — see `state.error`).
	 * Encoding may run your code (a codec, `toJSON()`); if that closes the client, the message is dropped.
	 */
	send(data: Out): boolean {
		const { logger } = this.options;
		const { session } = this;
		const stopped = this.stoppedError();
		if (stopped) {
			logger.warn(`[WebSocketClient] send() while closed (${stopped.code}) — message dropped`);
			return false;
		}
		if (this.mustDrop()) {
			logger.warn("[WebSocketClient] outgoing queue full — message dropped");
			return false;
		}
		let payload: OutgoingPayload;
		try {
			payload = this.encode(data);
		} catch (error) {
			logger.error("[WebSocketClient] send() could not encode the message:", toError(error).message);
			return false;
		}
		if (session.ended) {
			logger.warn("[WebSocketClient] closed while encoding — message dropped");
			return false;
		}
		const socket = this.writableSocket();
		if (socket) {
			try {
				socket.send(payload);
				return true;
			} catch (error) {
				logger.error("[WebSocketClient] send() failed:", error);
				return false;
			}
		}
		let buffered: OutgoingPayload;
		try {
			buffered = this.snapshot(payload);
		} catch (error) {
			logger.error("[WebSocketClient] send() could not buffer the message:", toError(error).message);
			return false;
		}
		if (!this.queue.push(buffered)) {
			logger.warn("[WebSocketClient] outgoing queue full — message dropped");
			return false;
		}
		this.flushQueue();
		return true;
	}

	/**
	 * Resolves once the message is handed to the socket. Rejects with a `WebSocketClientError`
	 * (`QUEUE_FULL`, `SERIALIZE`, `SEND_FAILED`, `TIMEOUT`, `ABORTED`, `CLOSED_BY_CLIENT`, `RECONNECT_*`).
	 * "Handed over" is not "delivered": for that, the server has to acknowledge the message.
	 * A number argument is the timeout (legacy form).
	 */
	sendAsync(data: Out, options: SendAsyncOptions | number = {}): Promise<void> {
		const { timeout = 10000, signal } = typeof options === "number" ? { timeout: options } : options;
		const { session } = this;
		const refused = () =>
			session.ended ??
			(signal?.aborted
				? new WebSocketClientError("ABORTED", "sendAsync() aborted", { cause: signal.reason })
				: undefined);
		let payload: OutgoingPayload;
		try {
			checkNumber("timeout", timeout);
			const error = this.stoppedError() ?? refused();
			if (error) throw error;
			if (this.mustDrop()) throw new WebSocketClientError("QUEUE_FULL", "Outgoing queue full");
			payload = this.encode(data);
			// Encoding may run code that closes the client or aborts the signal.
			const late = refused();
			if (late) throw late;
		} catch (error) {
			return Promise.reject(error);
		}
		// Connected with nothing queued: send directly, so `maxQueueSize: 0` only disables buffering.
		const socket = this.writableSocket();
		if (socket) {
			try {
				socket.send(payload);
				return Promise.resolve();
			} catch (error) {
				const late = refused();
				if (late) return Promise.reject(late);
				// Still open: the socket refused this payload, and retrying will not help.
				if (this.openSocket() === socket) {
					return Promise.reject(new WebSocketClientError("SEND_FAILED", toError(error).message, { cause: error }));
				}
				// The socket is going away: buffer it for the next connection.
				this.options.logger.error("[WebSocketClient] sendAsync() failed, buffering:", error);
				const last = refused(); // the logger may call the client too
				if (last) return Promise.reject(last);
			}
		}
		let buffered: OutgoingPayload;
		try {
			buffered = this.snapshot(payload);
		} catch (error) {
			return Promise.reject(error);
		}
		const sent = this.queue.pushAwaitable(buffered, { timeout, signal });
		this.flushQueue();
		return sent;
	}

	// ── Legacy single-handler API (deprecated, removed in 1.0) ───────────────
	// Each slot subscribes a wrapper of its own: a handler that is also passed to `on()` stays there.

	private readonly slots = {
		open: new HandlerSlot<EventHandler>(),
		message: new HandlerSlot<MessageHandler>(),
		close: new HandlerSlot<CloseHandler>(),
		error: new HandlerSlot<ErrorHandler>(),
	};

	/** @deprecated Use `on("open")`. */
	get onOpen(): EventHandler | undefined {
		return this.slots.open.current;
	}
	set onOpen(handler: EventHandler | undefined) {
		this.slots.open.set(handler, (h) => this.on("open", (event) => h(event)));
	}

	/** @deprecated Use `on("message")`. */
	get onMessage(): MessageHandler | undefined {
		return this.slots.message.current;
	}
	set onMessage(handler: MessageHandler | undefined) {
		this.slots.message.set(handler, (h) => this.on("message", ({ data, event }) => h(data, event)));
	}

	/** @deprecated Use `on("close")`. */
	get onClose(): CloseHandler | undefined {
		return this.slots.close.current;
	}
	set onClose(handler: CloseHandler | undefined) {
		this.slots.close.set(handler, (h) => this.on("close", (event) => h(event)));
	}

	/** @deprecated Use `on("error")`. */
	get onError(): ErrorHandler | undefined {
		return this.slots.error.current;
	}
	set onError(handler: ErrorHandler | undefined) {
		this.slots.error.set(handler, (h) => this.on("error", (event) => h(event)));
	}

	/** @deprecated Use `on("open", …)`. Replaces the previously set handler. */
	addOnOpenHandler = (handler?: EventHandler): void => {
		if (handler) this.onOpen = handler;
	};
	/** @deprecated Use `on("message", …)`. Replaces the previously set handler. */
	addOnMessageHandler = (handler?: MessageHandler): void => {
		if (handler) this.onMessage = handler;
	};
	/** @deprecated Use `on("close", …)`. Replaces the previously set handler. */
	addOnCloseHandler = (handler?: CloseHandler): void => {
		if (handler) this.onClose = handler;
	};
	/** @deprecated Use `on("error", …)`. Replaces the previously set handler. */
	addOnErrorHandler = (handler?: ErrorHandler): void => {
		if (handler) this.onError = handler;
	};

	// ── State machine ─────────────────────────────────────────────────────────

	/** The only place `current` changes. Exit actions release what the previous state owned. */
	private setState(next: InternalState): void {
		const prev = this.current;
		this.current = next;

		// `connecting` takes over the timer of `resolving`.
		if ("timer" in prev && prev.timer !== undefined && !("timer" in next && next.timer === prev.timer)) {
			this.options.clock.clearTimeout(prev.timer);
		}
		const prevConnection = connectionOf(prev);
		if (prevConnection && connectionOf(next) !== prevConnection) {
			// A socket that is still closing gets the arguments of `close()`, in case it was not told yet.
			if (prev.kind === "closing") prevConnection.dispose(prev.code, prev.reason);
			else prevConnection.dispose();
		}
		if (prev.kind === "open" && next.kind !== "open") this.heartbeat.stop();
		// Entry action, before listeners run: a listener that leaves `open` stops it again.
		if (next.kind === "open" && prev.kind !== "open") this.heartbeat.start();

		// Both are public as `connecting`, which was reported when the URL function was called.
		if (prev.kind === "resolving" && next.kind === "connecting") return;
		this.emitter.emit("statechange", { prev: toPublicState(prev), next: toPublicState(next) });
	}

	private startAttempt(attempt: number): void {
		const { WebSocketImpl } = this.options;
		const Impl = WebSocketImpl ?? (typeof WebSocket !== "undefined" ? WebSocket : undefined);
		if (!Impl) {
			this.fail(
				new WebSocketClientError(
					"NO_IMPLEMENTATION",
					"No WebSocket implementation available. Pass `WebSocketImpl` in options (e.g. from the `ws` package).",
				),
			);
			return;
		}

		const { urlProvider } = this;
		if (!urlProvider) {
			this.openConnection(Impl, this.url, attempt);
			return;
		}
		const resolving: InternalState = { kind: "resolving", attempt, alive: true, timer: this.startConnectTimer() };
		this.setState(resolving);
		// After close(), restart(), a timeout or a failure this attempt is not needed anymore.
		const isCurrent = () => this.current === resolving;
		// Never right away: the attempt may start inside another operation (`restart()`, a `reconnectPolicy`
		// that calls connect()), which first has to report the `close` of the attempt before.
		Promise.resolve()
			.then(() => (isCurrent() ? urlProvider() : ""))
			.then(
				(url) => {
					if (isCurrent()) this.openConnection(Impl, url, attempt);
				},
				(error) => {
					if (!isCurrent()) return;
					const message = `The URL function failed: ${toError(error).message}`;
					this.failAttempt(resolving, "The URL function failed", message, { cause: error });
				},
			);
	}

	private openConnection(Impl: WebSocketConstructor, url: string, attempt: number): void {
		const { binaryType } = this.options;
		const before = this.current;
		let connection: Connection | undefined;
		let failure: WebSocketClientError | undefined;
		try {
			if (this.urlProvider && typeof url !== "string") {
				throw new TypeError(`The URL function must return a string, got ${url === null ? "null" : typeof url}`);
			}
			(this as { url: string }).url = url; // read-only for users
			// The public getters expose the socket as a DOM `WebSocket`; custom implementations are
			// only required to provide `WebSocketLike`.
			const socket = (this.protocols !== undefined ? new Impl(url, this.protocols) : new Impl(url)) as WebSocket;
			connection = new Connection(socket, this.connectionEvents);
			if (binaryType) socket.binaryType = binaryType as BinaryType;
			connection.attach();
		} catch (error) {
			// Invalid URL, protocols or `binaryType` will not fix themselves — no retry.
			// Implementations quote the URL in their message. One from a function may contain a token, and
			// our messages are logged, so then the details are only in `cause`.
			const secret = this.urlProvider && typeof url === "string";
			const message = secret ? "The socket could not be created, see `cause`" : toError(error).message;
			failure = new WebSocketClientError("INVALID_SOCKET", message, { cause: error });
		}
		// The implementation called back into the client: what that call decided is newer.
		const superseded = this.current !== before;
		if (superseded || !connection || failure) connection?.dispose();
		if (superseded) return;
		if (!connection || failure) {
			this.fail(failure as WebSocketClientError);
			// With a URL function the attempt was already reported as `connecting`.
			if (before.kind === "resolving") {
				this.emitter.emit("close", syntheticCloseEvent(1006, "The socket could not be created"));
			}
			return;
		}
		this.lastSocket = connection.socket;
		const timer = before.kind === "resolving" ? before.timer : this.startConnectTimer();
		this.setState({ kind: "connecting", attempt, connection, timer });
	}

	private startConnectTimer(): TimerHandle | undefined {
		const { clock, connectTimeout } = this.options;
		if (connectTimeout <= 0) return undefined;
		const timer = clock.setTimeout(() => {
			const state = this.current;
			if ((state.kind !== "resolving" && state.kind !== "connecting") || state.timer !== timer) return;
			this.failAttempt(state, "Connect timeout", `Connect timeout: not open after ${connectTimeout} ms`);
		}, connectTimeout);
		return timer;
	}

	/**
	 * Start a new attempt now, dropping the current socket without waiting for its close event.
	 * Listeners and `shutdown()` still get a (synthetic) close for the dropped socket.
	 */
	private replaceConnection(event?: CloseEvent): void {
		const state = this.current;
		const wasAlive = isAlive(state);
		const closeEvent = state.kind === "closing" ? syntheticCloseEvent(state.code ?? 1000, state.reason ?? "") : event;
		this.startAttempt(0);
		if (wasAlive && closeEvent) this.emitter.emit("close", closeEvent);
	}

	private closeGracefully(code?: number, reason?: string): void {
		const state = this.current;
		if (state.kind === "closing") return;
		const logDropped = this.endSession(closedByClientError());
		if (state.kind === "connecting" || state.kind === "open") {
			const { connection } = state;
			// Keep the connection so its real close event still reaches listeners. The state comes first,
			// because an implementation may call `onclose` from inside `close()`.
			this.setState({ kind: "closing", connection, code, reason });
			// Unless a `statechange` listener replaced the socket, or it was lost before (see `handleDisconnect`).
			if (connectionOf(this.current) === connection && connection.isAlive)
				this.closeConnection(connection, code, reason);
		} else if (state.kind !== "closed" || state.reason !== "client") {
			this.setState({ kind: "closed", reason: "client" });
			// Still waiting for the URL function: there is no socket that could report it.
			if (isAlive(state)) {
				this.emitter.emit("close", syntheticCloseEvent(code ?? 1000, reason ?? ""));
			}
		}
		logDropped();
	}

	/** Close a socket and wait for its close event, or report one when the socket cannot be closed. */
	private closeConnection(connection: Connection, code?: number, reason?: string): void {
		if (!connection.close(code, reason)) {
			this.handleClose(connection, syntheticCloseEvent(1006, "The socket could not be closed"));
		}
	}

	/**
	 * The URL function failed or the attempt took too long. No socket event will report it, but it is
	 * a failed attempt like any other, as the next one may work.
	 */
	private failAttempt(
		state: Extract<InternalState, { kind: "resolving" | "connecting" }>,
		closeReason: string,
		message: string,
		options?: { cause: unknown },
	): void {
		if (state.kind === "resolving") state.alive = false;
		else state.connection.dispose();
		this.settleOpenWaiters(new WebSocketClientError("CONNECT_FAILED", message, options));
		this.handleDisconnect(syntheticCloseEvent(1006, closeReason), state.attempt);
		// Last, so a logger that calls the client is not overruled.
		this.options.logger.warn("[WebSocketClient]", message);
	}

	/** After losing a connection, which is no longer alive: wait and retry, or stop. */
	private handleDisconnect(event: CloseEvent, attempt: number): void {
		const { shouldReconnect, reconnectPolicy, backoff, clock, logger } = this.options;
		const lost = this.current;
		const next = attempt + 1;
		let announce: (() => void) | undefined;

		// User callbacks: a throw must not leave the client in `open` on a dead socket.
		let allowed = false;
		let delay: number | null = null;
		let callbackError: WebSocketClientError | undefined;
		try {
			allowed = shouldReconnect && reconnectPolicy(event, next);
			if (allowed && this.current === lost) delay = backoff.delay(next);
			if (delay !== null) {
				checkNumber("backoff.delay()", delay);
				delay = Math.min(delay, MAX_DELAY);
			}
		} catch (error) {
			callbackError = new WebSocketClientError(
				"RECONNECT_REJECTED",
				`reconnectPolicy or backoff failed: ${toError(error).message}`,
				{ cause: error },
			);
		}

		if (callbackError) logger.error("[WebSocketClient]", callbackError.message);
		if (this.current !== lost) {
			// The callback called close(), connect() or restart(): that decision is newer. No event will
			// come from the lost socket anymore, so finish closing and report its close here.
			if (this.current.kind === "closing" && connectionOf(this.current) === connectionOf(lost)) {
				this.setState({ kind: "closed", reason: "client" });
			}
		} else if (callbackError) {
			this.stop("fatal", callbackError);
		} else if (!allowed) {
			this.stop("policy", new WebSocketClientError("RECONNECT_REJECTED", `Connection closed (code ${event.code})`));
		} else if (delay === null) {
			const error = new WebSocketClientError("RECONNECT_EXHAUSTED", "Reconnect attempts exhausted");
			this.stop("exhausted", error);
			logger.warn(`[WebSocketClient] giving up after ${attempt} reconnect attempts`);
			announce = () => {
				// A listener may already have called connect(): then the client has not given up.
				if (this.current.kind === "closed" && this.current.error === error) {
					this.emitter.emit("reconnectfailed", { attempts: attempt });
				}
			};
		} else {
			const wait = delay;
			const timer = clock.setTimeout(() => this.handleBackoffElapsed(timer), wait);
			this.setState({ kind: "waiting", attempt: next, delay: wait, until: clock.now() + wait, timer });
			announce = () => {
				// A close listener may already have called connect()/close().
				if (this.current.kind === "waiting" && this.current.timer === timer) {
					this.emitter.emit("reconnecting", { attempt: next, delay: wait });
				}
			};
		}

		this.emitter.emit("close", event);
		announce?.();
	}

	private handleBackoffElapsed(timer: unknown): void {
		if (this.current.kind === "waiting" && this.current.timer === timer) this.startAttempt(this.current.attempt);
	}

	private stop(reason: "policy" | "exhausted" | "fatal", error: WebSocketClientError): void {
		const logDropped = this.endSession(error);
		this.setState({ kind: "closed", reason, error });
		logDropped();
	}

	private fail(error: WebSocketClientError): void {
		this.stop("fatal", error);
		this.options.logger.error("[WebSocketClient]", error.message);
	}

	/**
	 * Drop buffered messages and pending promises, also of messages being encoded right now. Called
	 * before the state change, so what a `statechange` listener starts (e.g. a new `connect()`) is not
	 * rejected along with it. Returns a function that logs, for after the change: a logger may call
	 * the client too.
	 */
	private endSession(error: Error): () => void {
		this.session.ended = error;
		this.session = {};
		this.settleOpenWaiters(error);
		const dropped = this.queue.rejectAll(error);
		return () => {
			if (dropped) this.options.logger.warn(`[WebSocketClient] ${dropped} queued message(s) dropped:`, error.message);
		};
	}

	// ── Connection events ─────────────────────────────────────────────────────

	private handleOpen(connection: Connection, event: Event): void {
		const state = this.current;
		if (state.kind !== "connecting" || state.connection !== connection) return;
		const opened: InternalState = { kind: "open", connection, attempt: state.attempt, openedAt: this.elapsed() };
		this.setState(opened);
		// A `statechange` listener may have called close() or restart().
		if (this.current !== opened) return;
		this.settleOpenWaiters();
		// Buffered (older) messages go out before anything sent from "open" listeners.
		this.flushQueue();
		// So may a socket that fails while it is written to.
		if (this.current === opened) this.emitter.emit("open", event);
	}

	private handleMessage(connection: Connection, event: MessageEvent): void {
		if (connectionOf(this.current) !== connection) return;
		this.heartbeat.touch();
		let data: In;
		try {
			data = this.options.codec.decode(event.data);
		} catch (cause) {
			const error =
				cause instanceof WebSocketClientError && cause.code === "DECODE"
					? cause
					: new WebSocketClientError("DECODE", `Failed to decode message: ${toError(cause).message}`, { cause });
			if (this.emitter.listenerCount("messageerror")) this.emitter.emit("messageerror", { error, event });
			else this.options.logger.error("[WebSocketClient] failed to decode message:", error);
			return;
		}
		this.emitter.emit("message", { data, event });
	}

	private handleError(connection: Connection, event: Event): void {
		if (connectionOf(this.current) !== connection) return;
		this.emitter.emit("error", event);
		if (this.options.errorPolicy === "close" && connection.isAlive) this.closeConnection(connection);
	}

	private handleClose(connection: Connection, event: CloseEvent): void {
		const state = this.current;
		if (connectionOf(state) !== connection) return;

		if (state.kind === "closing") {
			this.setState({ kind: "closed", reason: "client" });
			this.emitter.emit("close", event);
			return;
		}
		if (state.kind === "connecting") {
			this.settleOpenWaiters(
				new WebSocketClientError("CONNECT_FAILED", `WebSocket closed before opening (code ${event.code})`),
			);
		}
		connection.dispose(); // already released, unless the socket could not be closed
		const attempt =
			state.kind === "connecting" ? state.attempt : state.kind === "open" ? this.attemptAfterOpen(state) : 0;
		this.handleDisconnect(event, attempt);
	}

	private handleHeartbeatTimeout(): void {
		const state = this.current;
		if (state.kind !== "open") return;
		// Its own close event may take minutes; from here on this is an ordinary lost connection.
		state.connection.dispose();
		this.handleDisconnect(syntheticCloseEvent(1006, "Heartbeat timeout"), this.attemptAfterOpen(state));
		// Last, so a logger that calls the client is not overruled.
		const { logger, heartbeatTimeout } = this.options;
		logger.warn(`[WebSocketClient] heartbeat timeout: nothing received for ${heartbeatTimeout} ms`);
	}

	/** A connection that stayed open long enough starts the backoff over; a quick drop continues it. */
	private attemptAfterOpen(state: Extract<InternalState, { kind: "open" }>): number {
		const stable = this.elapsed() - state.openedAt >= this.options.resetBackoffAfter;
		return stable ? 0 : state.attempt;
	}

	// ── Helpers ───────────────────────────────────────────────────────────────

	private elapsed(): number {
		const { clock } = this.options;
		return clock.monotonic ? clock.monotonic() : clock.now();
	}

	/** Encode with the codec; failures become `SERIALIZE` errors. */
	private encode(data: Out): OutgoingPayload {
		try {
			return this.options.codec.encode(data);
		} catch (error) {
			throw new WebSocketClientError("SERIALIZE", toError(error).message, { cause: error });
		}
	}

	/** Copy for the queue (see `snapshotPayload`); a payload that cannot be copied is a `SERIALIZE` error. */
	private snapshot(payload: OutgoingPayload): OutgoingPayload {
		try {
			return snapshotPayload(payload);
		} catch (error) {
			throw new WebSocketClientError("SERIALIZE", toError(error).message, { cause: error });
		}
	}

	/** Why sending is pointless right now: closed by the client, or reconnecting has stopped. */
	private stoppedError(): WebSocketClientError | undefined {
		const state = this.current;
		if (state.kind === "closing") return closedByClientError();
		if (state.kind !== "closed") return undefined;
		return state.reason === "client" ? closedByClientError() : state.error;
	}

	/** The socket if it takes messages now: a CLOSING one ignores them without an error. */
	private openSocket(): WebSocket | undefined {
		const state = this.current;
		if (state.kind !== "open" || !state.connection.isAlive) return undefined;
		return state.connection.socket.readyState === SOCKET_OPEN ? state.connection.socket : undefined;
	}

	/** The socket to write to directly, unless older messages are waiting. */
	private writableSocket(): WebSocket | undefined {
		return this.queue.size > 0 ? undefined : this.openSocket();
	}

	/** Neither sending nor buffering is possible, so there is no point in encoding. */
	private mustDrop(): boolean {
		return this.queue.isFull && !this.writableSocket();
	}

	private flushQueue(): void {
		this.queue.drain(
			() => this.openSocket(),
			(error, dropped) =>
				this.options.logger.error(
					`[WebSocketClient] failed to send queued message${dropped ? ", message dropped" : ""}:`,
					error,
				),
		);
	}

	private sendPing(ping: () => string): void {
		try {
			const message = ping();
			this.openSocket()?.send(message);
		} catch (error) {
			this.options.logger.warn("[WebSocketClient] ping failed:", error);
		}
	}

	private waitForOpen(signal: AbortSignal | undefined): Promise<void> {
		const opened = new Promise<void>((resolve, reject) => {
			if (signal?.aborted) {
				reject(new WebSocketClientError("ABORTED", "connect() aborted", { cause: signal.reason }));
				return;
			}
			const waiter: Waiter = { resolve, reject };
			if (signal) {
				const onAbort = () => {
					this.openWaiters = this.openWaiters.filter((w) => w !== waiter);
					reject(new WebSocketClientError("ABORTED", "connect() aborted", { cause: signal.reason }));
				};
				signal.addEventListener("abort", onAbort, { once: true });
				waiter.cleanup = () => signal.removeEventListener("abort", onAbort);
			}
			this.openWaiters.push(waiter);
		});
		// Fire-and-forget callers must not trigger unhandled rejections.
		opened.catch(() => {});
		return opened;
	}

	private settleOpenWaiters(error?: Error): void {
		const waiters = this.openWaiters;
		this.openWaiters = [];
		for (const waiter of waiters) {
			waiter.cleanup?.();
			if (error) waiter.reject(error);
			else waiter.resolve();
		}
	}
}
