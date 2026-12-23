/**
 * The part of a socket the client relies on. Structural, so implementations with their own types
 * (`ws`, `isomorphic-ws`, undici) can be passed without a cast.
 */
export interface WebSocketLike {
	readonly readyState: number;
	binaryType: string;
	// biome-ignore lint/suspicious/noExplicitAny: implementations accept different payload types.
	send(data: any): void;
	close(code?: number, reason?: string): void;
	// biome-ignore lint/suspicious/noExplicitAny: implementations use their own event types.
	onopen: ((event: any) => void) | null;
	// biome-ignore lint/suspicious/noExplicitAny: implementations use their own event types.
	onmessage: ((event: any) => void) | null;
	// biome-ignore lint/suspicious/noExplicitAny: implementations use their own event types.
	onerror: ((event: any) => void) | null;
	// biome-ignore lint/suspicious/noExplicitAny: implementations use their own event types.
	onclose: ((event: any) => void) | null;
}

/** Any constructor compatible with the browser `WebSocket` (e.g. the `ws` / `isomorphic-ws` packages). */
export type WebSocketConstructor = new (url: string, protocols?: string | string[]) => WebSocketLike;

const ignore = () => {};

export interface ConnectionEvents {
	open(connection: Connection, event: Event): void;
	message(connection: Connection, event: MessageEvent): void;
	error(connection: Connection, event: Event): void;
	close(connection: Connection, event: CloseEvent): void;
}

/**
 * One connection attempt: owns one socket and its handlers. After `dispose()` (or the socket's
 * close event) it never reports anything again, so events from replaced sockets cannot leak.
 */
export class Connection {
	private alive = true;

	constructor(
		readonly socket: WebSocket,
		events: ConnectionEvents,
	) {
		socket.onopen = (event) => {
			if (this.alive) events.open(this, event);
		};
		socket.onmessage = (event) => {
			if (this.alive) events.message(this, event);
		};
		socket.onerror = (event) => {
			if (this.alive) events.error(this, event);
		};
		socket.onclose = (event) => {
			if (!this.alive) return;
			this.release();
			events.close(this, event);
		};
	}

	get isAlive(): boolean {
		return this.alive;
	}

	/** Graceful close: the close event is still reported. */
	close(code?: number, reason?: string): void {
		safeClose(this.socket, code, reason);
	}

	/** Immediate teardown: detach handlers and close; nothing is reported anymore. */
	dispose(): void {
		if (!this.alive) return;
		this.release();
		safeClose(this.socket);
	}

	private release() {
		this.alive = false;
		this.socket.onopen = null;
		this.socket.onmessage = null;
		// Not `null`: EventEmitter-based sockets (`ws`) emit `error` after close() on a socket that
		// is still connecting, and an `error` event without a listener crashes Node.js.
		this.socket.onerror = ignore;
		this.socket.onclose = null;
	}
}

function safeClose(socket: WebSocket, code?: number, reason?: string) {
	try {
		socket.close(code, reason);
	} catch {
		// invalid code/reason — fall back to a plain close
		try {
			socket.close();
		} catch {
			// socket already unusable
		}
	}
}
