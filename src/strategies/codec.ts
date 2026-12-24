/** Binary payloads accepted by `WebSocket.send()` (`SharedArrayBuffer`-backed data is not allowed by the spec). */
export type WebSocketBinaryData = BufferSource | Blob;
export type OutgoingPayload = string | WebSocketBinaryData;

/** Converts outgoing values to wire payloads and incoming payloads to values. */
export interface Codec<In = unknown, Out = unknown> {
	/** May throw; the message is then rejected / dropped with a `SERIALIZE` error. */
	encode(data: Out): OutgoingPayload;
	/** May throw; the message is then dropped and reported as `messageerror`. */
	decode(data: unknown): In;
}

/** `instanceof` fails for objects from another realm (an iframe, a `node:vm` context); this does not. */
const tagOf = (data: unknown): string => Object.prototype.toString.call(data).slice(8, -1);
const isArrayBuffer = (data: unknown): data is ArrayBuffer => tagOf(data) === "ArrayBuffer";

function isShared(data: unknown): boolean {
	return tagOf(ArrayBuffer.isView(data) ? data.buffer : data) === "SharedArrayBuffer";
}

/** A transferred (detached) buffer has no bytes and throws on any copy. */
function isDetached(data: unknown): boolean {
	const buffer = ArrayBuffer.isView(data) ? data.buffer : data;
	if (!isArrayBuffer(buffer)) return false;
	const flag = (buffer as { detached?: boolean }).detached;
	if (typeof flag === "boolean") return flag;
	try {
		buffer.slice(0, 0);
		return false;
	} catch {
		return true;
	}
}

export function isWirePayload(data: unknown): data is OutgoingPayload {
	return (
		typeof data === "string" ||
		(ArrayBuffer.isView(data) && !isShared(data)) ||
		["ArrayBuffer", "Blob", "File"].includes(tagOf(data)) ||
		// Not every runtime tags its own class, for example React Native.
		(typeof Blob !== "undefined" && data instanceof Blob)
	);
}

/**
 * A copy of binary payloads, so buffering a message is not affected by the caller reusing its
 * buffer afterwards. Strings and Blobs are immutable and returned as-is.
 */
export function snapshotPayload(payload: OutgoingPayload): OutgoingPayload {
	if (isArrayBuffer(payload)) return payload.slice(0);
	if (ArrayBuffer.isView(payload)) {
		return new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength).slice();
	}
	return payload;
}

function encodeDefault(data: unknown): OutgoingPayload {
	if (isShared(data)) throw new TypeError("SharedArrayBuffer-backed data cannot be sent over a WebSocket");
	if (isDetached(data)) throw new TypeError("A detached (transferred) ArrayBuffer cannot be sent");
	if (isWirePayload(data)) return data;
	const json = JSON.stringify(data);
	if (json === undefined) throw new TypeError(`Cannot serialize value of type ${typeof data}`);
	return json;
}

/**
 * Strings and binary data are sent as-is, other values are `JSON.stringify`-ed.
 * Incoming strings are `JSON.parse`-d; binary is untouched.
 *
 * A string that is not valid JSON is not an error: it is delivered as that string, whatever `In`
 * says. Use `schemaCodec()` to reject messages of the wrong shape.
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
