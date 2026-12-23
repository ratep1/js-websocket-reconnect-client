import { constantBackoff, exponentialBackoff } from "../../strategies/backoff.ts";
import { isWirePayload, jsonCodec, rawCodec } from "../../strategies/codec.ts";

describe("exponentialBackoff", () => {
	it("doubles, caps and adds jitter", () => {
		const backoff = exponentialBackoff({ base: 100, max: 500, jitter: 10, random: () => 0.5 });
		expect([1, 2, 3, 4, 5].map((n) => backoff.delay(n))).toEqual([105, 205, 405, 505, 505]);
	});

	it("gives up after maxAttempts", () => {
		const backoff = exponentialBackoff({ maxAttempts: 2, jitter: 0 });
		expect(backoff.delay(2)).toBe(2000);
		expect(backoff.delay(3)).toBeNull();
	});

	it("treats 0 and Infinity as unlimited", () => {
		expect(exponentialBackoff({ maxAttempts: 0 }).delay(1000)).not.toBeNull();
		expect(exponentialBackoff({ maxAttempts: Number.POSITIVE_INFINITY }).delay(1000)).not.toBeNull();
	});
});

describe("constantBackoff", () => {
	it("returns the same delay until maxAttempts", () => {
		const backoff = constantBackoff(250, { maxAttempts: 3 });
		expect([1, 2, 3, 4].map((n) => backoff.delay(n))).toEqual([250, 250, 250, null]);
	});
});

describe("jsonCodec", () => {
	const codec = jsonCodec();

	it("encodes strings and binary as-is, everything else as JSON", () => {
		const bytes = new Uint8Array([1]);
		expect(codec.encode("x")).toBe("x");
		expect(codec.encode(bytes)).toBe(bytes);
		expect(codec.encode({ a: 1 })).toBe('{"a":1}');
	});

	it("throws a TypeError for values JSON cannot represent", () => {
		expect(() => codec.encode(undefined)).toThrow(TypeError);
	});

	it("decodes JSON strings and leaves the rest alone", () => {
		const buffer = new ArrayBuffer(1);
		expect(codec.decode('{"a":1}')).toEqual({ a: 1 });
		expect(codec.decode("not json")).toBe("not json");
		expect(codec.decode(buffer)).toBe(buffer);
	});
});

describe("rawCodec", () => {
	it("does not parse incoming data", () => {
		expect(rawCodec().decode('{"a":1}')).toBe('{"a":1}');
	});
});

describe("isWirePayload", () => {
	it("recognises strings and binary types", () => {
		expect(isWirePayload("s")).toBe(true);
		expect(isWirePayload(new ArrayBuffer(1))).toBe(true);
		expect(isWirePayload(new DataView(new ArrayBuffer(1)))).toBe(true);
		expect(isWirePayload(new Blob(["x"]))).toBe(true);
		expect(isWirePayload({})).toBe(false);
	});
});
