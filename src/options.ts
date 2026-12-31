import { type Clock, systemClock } from "./clock.ts";
import type { WebSocketConstructor } from "./connection.ts";
import { type BackoffStrategy, exponentialBackoff } from "./strategies/backoff.ts";
import { type Codec, jsonCodec, rawCodec } from "./strategies/codec.ts";
import { check, checkCount, checkNumber, MAX_DELAY } from "./validate.ts";

export interface Logger {
	debug?: (...args: unknown[]) => void;
	info?: (...args: unknown[]) => void;
	warn?: (...args: unknown[]) => void;
	error?: (...args: unknown[]) => void;
}

/** The given logger, looked up on every call; one that is missing a method or throws cannot interrupt the client. */
function safeLogger(logger: Logger): Required<Logger> {
	const method =
		(level: keyof Logger) =>
		(...args: unknown[]) => {
			try {
				logger[level]?.(...args);
			} catch {
				// There is nowhere left to report it.
			}
		};
	return { debug: method("debug"), info: method("info"), warn: method("warn"), error: method("error") };
}

/**
 * Decides whether to reconnect after a close. `attempt` is the 1-based number of the reconnect
 * that would follow. Example: `(event) => event.code < 4000`.
 */
export type ReconnectPolicy = (event: CloseEvent, attempt: number) => boolean;

export interface WebSocketClientOptions<In = unknown, Out = unknown> {
	/** Reconnect automatically when the connection is lost. Default: `true`. */
	shouldReconnect?: boolean;
	/** Reconnect delay strategy. Default: `exponentialBackoff()` built from the `backoff*` shorthands below. */
	backoff?: BackoffStrategy;
	/** Per-close veto on reconnecting. Default: always reconnect. */
	reconnectPolicy?: ReconnectPolicy;
	/** Message encoding/decoding. Default: `jsonCodec()` (or `rawCodec()` when `parsedMessage: false`). */
	codec?: Codec<In, Out>;

	/** Shorthand for `exponentialBackoff({ base })`, ignored when `backoff` is set. Default: `1000`. */
	backoffBase?: number;
	/** Shorthand for `exponentialBackoff({ max })`, ignored when `backoff` is set. Default: `30000`, or `backoffBase` if that is higher. */
	backoffMax?: number;
	/** Shorthand for `exponentialBackoff({ jitter })`, ignored when `backoff` is set. Default: `300`. */
	backoffJitter?: number;
	/** Shorthand for `exponentialBackoff({ maxAttempts })`; `0` = unlimited. Ignored when `backoff` is set. Default: `10`. */
	reconnectRetryMaxNumber?: number;
	/**
	 * A connection must stay open this long (ms) before the reconnect attempt counter resets.
	 * A server that accepts and then drops the connection right away therefore still backs off
	 * and eventually exhausts the attempts. `0` resets on every open. Default: `5000`.
	 */
	resetBackoffAfter?: number;
	/**
	 * @deprecated Use `backoffBase` or `backoff`. Used as `backoffBase` when that is not set.
	 * `0` keeps its old meaning, no reconnect (prefer `shouldReconnect: false`).
	 */
	reconnectRetryTimeout?: number;
	/** Shorthand: `false` selects `rawCodec()`. Ignored when `codec` is set. Default: `true`. */
	parsedMessage?: boolean;

	/**
	 * An attempt that is not open after this many ms has failed, and the next one follows after the
	 * backoff. Includes the time a URL function takes. `0` = no limit of our own. Default: `0`.
	 */
	connectTimeout?: number;
	/** Messages buffered while not connected. `0` disables buffering. Default: `100`. */
	maxQueueSize?: number;
	/** Send `pingMessage` every this many ms. `0` disables pings. Default: `0`. */
	heartbeatInterval?: number;
	/**
	 * Reconnect when nothing was received for this many ms. Works on its own; combine it with
	 * `heartbeatInterval` + `pingMessage` so an idle but healthy server has something to answer.
	 * `0` disables the check. Default: `0`.
	 */
	heartbeatTimeout?: number;
	/** Sent every `heartbeatInterval` ms, as-is. Default: none. */
	pingMessage?: string | (() => string);
	/**
	 * On a socket `error` event: `'notify'` (default) only emits `error` — browsers follow up with
	 * `close`, which triggers the reconnect logic; `'close'` also closes the socket immediately.
	 */
	errorPolicy?: "notify" | "close";

	/** WebSocket implementation instead of the global `WebSocket` (e.g. `ws` on Node.js < 22). */
	WebSocketImpl?: WebSocketConstructor;
	/** `binaryType` applied to every new socket. Other values than the standard ones need a `WebSocketImpl` that supports them. */
	binaryType?: BinaryType | (string & Record<never, never>); // still suggests the standard values
	/** Time source and timers. Default: the global timers. */
	clock?: Clock;
	/** Receives warnings, errors and (with `debug`) lifecycle logs. Default: `console`. */
	logger?: Logger;
	/** Log state changes through `logger.debug`. Default: `false`. */
	debug?: boolean;
}

export interface ResolvedOptions<In = unknown, Out = unknown> {
	shouldReconnect: boolean;
	backoff: BackoffStrategy;
	reconnectPolicy: ReconnectPolicy;
	codec: Codec<In, Out>;
	backoffBase: number;
	backoffMax: number;
	backoffJitter: number;
	reconnectRetryMaxNumber: number;
	resetBackoffAfter: number;
	reconnectRetryTimeout: number;
	parsedMessage: boolean;
	connectTimeout: number;
	maxQueueSize: number;
	heartbeatInterval: number;
	heartbeatTimeout: number;
	pingMessage: string | (() => string);
	errorPolicy: "notify" | "close";
	WebSocketImpl: WebSocketConstructor | undefined;
	binaryType: string | undefined;
	clock: Clock;
	/** Wraps the given logger, so an exception from it is ignored. */
	logger: Required<Logger>;
	debug: boolean;
}

const DEFAULTS = {
	shouldReconnect: true,
	backoffBase: 1000,
	backoffMax: 30000,
	backoffJitter: 300,
	reconnectRetryMaxNumber: 10,
	resetBackoffAfter: 5000,
	reconnectRetryTimeout: 1000,
	parsedMessage: true,
	connectTimeout: 0,
	maxQueueSize: 100,
	heartbeatInterval: 0,
	heartbeatTimeout: 0,
	pingMessage: "",
	errorPolicy: "notify",
	logger: console,
	debug: false,
} as const;

/** One value of the right type for every option. */
const SAMPLES: Record<string, unknown> = {
	...DEFAULTS,
	backoff: {},
	codec: {},
	clock: {},
	reconnectPolicy: resolveOptions,
	WebSocketImpl: resolveOptions,
	binaryType: "",
};
/** Methods an option must have. */
const REQUIRED: Record<string, string[]> = {
	backoff: ["delay"],
	codec: ["encode", "decode"],
	clock: ["now", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
};
/** Methods an option may have. */
const OPTIONAL: Record<string, string[]> = { clock: ["monotonic"], logger: ["debug", "info", "warn", "error"] };
const COUNTS = ["reconnectRetryMaxNumber", "maxQueueSize"];
/** Numbers that never become a timer delay as they are, so they have no upper limit. */
const UNLIMITED = ["backoffMax", "resetBackoffAfter"];

/** For values TypeScript cannot check: plain JavaScript, configuration files, environment variables. */
function validate(given: Record<string, unknown>): void {
	for (const [name, value] of Object.entries(given)) {
		const type = typeof SAMPLES[name];
		if (COUNTS.includes(name)) checkCount(name, value);
		else if (type === "number") checkNumber(name, value, UNLIMITED.includes(name) ? undefined : MAX_DELAY);
		else if (name === "errorPolicy") check(name, value, value === "notify" || value === "close", '"notify" or "close"');
		else if (type !== "undefined" && !(name === "pingMessage" && typeof value === "function")) {
			check(name, value, value !== null && typeof value === type, `of type ${type}`);
		}
		const methods = value as Record<string, unknown>;
		const isMethod = (key: string) => typeof methods[key] === "function";
		for (const key of REQUIRED[name] ?? []) check(`${name}.${key}`, methods[key], isMethod(key), "a function");
		for (const key of OPTIONAL[name] ?? []) {
			check(`${name}.${key}`, methods[key], methods[key] === undefined || isMethod(key), "a function");
		}
	}
}

/** Validate, merge defaults and turn the flat legacy shorthands into strategies. */
export function resolveOptions<In, Out>(options: WebSocketClientOptions<In, Out> = {}): ResolvedOptions<In, Out> {
	check("options", options, options !== null && typeof options === "object", "of type object");
	const given = stripUndefined(options);
	validate(given);
	const { binaryType } = given;
	if (binaryType !== undefined && !given.WebSocketImpl) {
		check("binaryType", binaryType, binaryType === "blob" || binaryType === "arraybuffer", '"blob" or "arraybuffer"');
	}
	const givenBase = given.backoffBase ?? given.reconnectRetryTimeout;
	const backoffBase = givenBase ?? DEFAULTS.backoffBase;
	const backoffMax = given.backoffMax ?? Math.max(DEFAULTS.backoffMax, backoffBase);
	if (givenBase !== undefined && given.backoff === undefined) {
		check("backoffMax", backoffMax, backoffMax >= backoffBase, `>= backoffBase (${backoffBase})`);
	}
	const flat = { ...DEFAULTS, ...given, backoffBase, backoffMax };
	// Legacy: `reconnectRetryTimeout: 0` disabled reconnecting in 0.0.x.
	if (given.reconnectRetryTimeout === 0 && given.backoffBase === undefined && given.backoff === undefined) {
		flat.shouldReconnect = false;
	}

	return {
		...flat,
		backoff:
			given.backoff ??
			exponentialBackoff({
				// Only a `max` below the default base may get here; the base is then capped by it.
				base: Math.min(backoffBase, backoffMax),
				max: backoffMax,
				jitter: flat.backoffJitter,
				maxAttempts: flat.reconnectRetryMaxNumber,
			}),
		reconnectPolicy: given.reconnectPolicy ?? (() => true),
		codec: given.codec ?? (flat.parsedMessage ? jsonCodec<In, Out>() : rawCodec<In, Out>()),
		WebSocketImpl: given.WebSocketImpl,
		binaryType: given.binaryType,
		clock: given.clock ?? systemClock,
		logger: safeLogger(flat.logger),
	};
}

function stripUndefined<T extends object>(value: T): Partial<T> {
	return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}
