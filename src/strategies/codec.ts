/** Binary payloads accepted by `WebSocket.send()`. */
export type WebSocketBinaryData = ArrayBufferLike | ArrayBufferView | Blob;
export type OutgoingPayload = string | WebSocketBinaryData;

/** Converts outgoing values to wire payloads and incoming payloads to values. */
export interface Codec<In = unknown, Out = unknown> {
	/** May throw; the message is then rejected / dropped with a `SERIALIZE` error. */
	encode(data: Out): OutgoingPayload;
	decode(data: unknown): In;
}

export function isWirePayload(data: unknown): data is OutgoingPayload {
	return (
		typeof data === "string" ||
		data instanceof ArrayBuffer ||
		ArrayBuffer.isView(data) ||
		(typeof SharedArrayBuffer !== "undefined" && data instanceof SharedArrayBuffer) ||
		(typeof Blob !== "undefined" && data instanceof Blob)
	);
}

function encodeDefault(data: unknown): OutgoingPayload {
	if (isWirePayload(data)) return data;
	const json = JSON.stringify(data);
	if (json === undefined) throw new TypeError(`Cannot serialize value of type ${typeof data}`);
	return json;
}

/**
 * Strings and binary data are sent as-is, other values are `JSON.stringify`-ed.
 * Incoming strings are `JSON.parse`-d when possible (otherwise delivered raw); binary is untouched.
 */
export function jsonCodec<In = unknown, Out = unknown>(): Codec<In, Out> {
	return {
		encode: encodeDefault,
		decode(data) {
			if (typeof data !== "string") return data as In;
			try {
				return JSON.parse(data) as In;
			} catch {
				return data as In;
			}
		},
	};
}

/** Like `jsonCodec`, but incoming messages are delivered exactly as received. */
export function rawCodec<In = unknown, Out = unknown>(): Codec<In, Out> {
	return { encode: encodeDefault, decode: (data) => data as In };
}
