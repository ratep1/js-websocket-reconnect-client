export type WebSocketClientErrorCode =
	| "ABORTED"
	| "CLOSED_BY_CLIENT"
	| "CONNECT_FAILED"
	| "DECODE"
	| "INVALID_OPTIONS"
	| "INVALID_SOCKET"
	| "NO_IMPLEMENTATION"
	| "QUEUE_FULL"
	| "RECONNECT_EXHAUSTED"
	| "RECONNECT_REJECTED"
	| "SEND_FAILED"
	| "SERIALIZE"
	| "TIMEOUT";

/** Every error the client throws, rejects with or reports. Branch on `code`, not on the message. */
export class WebSocketClientError extends Error {
	readonly code: WebSocketClientErrorCode;
	/** The original error, if there is one. */
	declare readonly cause?: unknown;

	constructor(code: WebSocketClientErrorCode, message: string, options?: { cause?: unknown }) {
		super(message);
		this.name = "WebSocketClientError";
		this.code = code;
		// Set by hand: ES2020 engines ignore the second argument of `Error`. Not enumerable, like the native one.
		if (options && "cause" in options) {
			Object.defineProperty(this, "cause", { value: options.cause, configurable: true, writable: true });
		}
	}
}

export function toError(value: unknown): Error {
	try {
		return value instanceof Error ? value : new Error(String(value));
	} catch {
		// `Object.create(null)` and the like cannot be converted to a string.
		return new Error("Unknown error");
	}
}
