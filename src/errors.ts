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

	constructor(code: WebSocketClientErrorCode, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "WebSocketClientError";
		this.code = code;
	}
}

export function toError(value: unknown): Error {
	return value instanceof Error ? value : new Error(String(value));
}
