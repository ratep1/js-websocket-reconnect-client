export type WebSocketClientErrorCode =
	| "ABORTED"
	| "CLOSED_BY_CLIENT"
	| "CONNECT_FAILED"
	| "INVALID_SOCKET"
	| "NO_IMPLEMENTATION"
	| "QUEUE_FULL"
	| "RECONNECT_EXHAUSTED"
	| "RECONNECT_REJECTED"
	| "SEND_FAILED"
	| "SERIALIZE"
	| "TIMEOUT";

/** Every error the client rejects with. Branch on `code`, not on the message. */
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
	return value instanceof Error ? value : new Error(String(value));
}
