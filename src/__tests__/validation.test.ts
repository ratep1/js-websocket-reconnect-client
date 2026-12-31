import { z } from "zod";
import { systemClock } from "../clock.ts";
import CjsDefault from "../default.ts";
import {
	constantBackoff,
	exponentialBackoff,
	rawCodec,
	type StandardSchema,
	schemaCodec,
	WebSocketClient,
	WebSocketClientError,
	type WebSocketClientOptions,
	type WebSocketConstructor,
} from "../index.ts";
import { MockWebSocket } from "./helpers/MockWebSocket.ts";

const logger = { warn: vi.fn(), error: vi.fn() };
const create = <In = unknown>(options: Record<string, unknown> = {}) =>
	new WebSocketClient<In>("ws://x", undefined, {
		WebSocketImpl: MockWebSocket as unknown as WebSocketConstructor,
		logger,
		...options,
	} as WebSocketClientOptions<In>);

const invalid = (message: string) => expect.objectContaining({ code: "INVALID_OPTIONS", message });

beforeEach(() => {
	MockWebSocket.reset();
	logger.warn.mockClear();
	logger.error.mockClear();
});

describe("option validation", () => {
	const delays = [
		"backoffBase",
		"backoffJitter",
		"reconnectRetryTimeout",
		"heartbeatInterval",
		"heartbeatTimeout",
		"connectTimeout",
	];
	const limits = ["backoffMax", "reconnectRetryMaxNumber", "resetBackoffAfter", "maxQueueSize"];

	it.each([...delays, ...limits])("%s rejects anything but a number >= 0", (name) => {
		for (const value of ["5000", Number.NaN, -1, null, true, {}]) {
			expect(() => create({ [name]: value }), String(value)).toThrow(WebSocketClientError);
		}
	});

	it.each(delays)("%s rejects what a timer cannot hold", (name) => {
		expect(() => create({ [name]: 2 ** 31 })).toThrow(
			invalid(`${name} must be a number from 0 to 2147483647, got 2147483648`),
		);
		expect(() => create({ [name]: Number.POSITIVE_INFINITY })).toThrow(WebSocketClientError);
		expect(() => create({ [name]: 2 ** 31 - 1 })).not.toThrow();
	});

	it.each(limits)("%s accepts Infinity", (name) => {
		expect(() => create({ [name]: Number.POSITIVE_INFINITY })).not.toThrow();
	});

	it.each([
		["shouldReconnect", "false", 'shouldReconnect must be of type boolean, got "false"'],
		["parsedMessage", 0, "parsedMessage must be of type boolean, got 0"],
		["debug", "1", 'debug must be of type boolean, got "1"'],
		["errorPolicy", "ignore", 'errorPolicy must be "notify" or "close", got "ignore"'],
		["pingMessage", 1, "pingMessage must be of type string, got 1"],
		["binaryType", 1, "binaryType must be of type string, got 1"],
		["backoff", () => 1, "backoff must be of type object, got function"],
		["codec", null, "codec must be of type object, got null"],
		["clock", "x", 'clock must be of type object, got "x"'],
		["logger", null, "logger must be of type object, got null"],
		["reconnectPolicy", true, "reconnectPolicy must be of type function, got true"],
		["WebSocketImpl", {}, "WebSocketImpl must be of type function, got object"],
		["maxQueueSize", "10", 'maxQueueSize must be a whole number >= 0 or Infinity, got "10"'],
		["maxQueueSize", 1.5, "maxQueueSize must be a whole number >= 0 or Infinity, got 1.5"],
		["reconnectRetryMaxNumber", 2.5, "reconnectRetryMaxNumber must be a whole number >= 0 or Infinity, got 2.5"],
		["backoff", {}, "backoff.delay must be a function, got undefined"],
		["codec", { encode: String }, "codec.decode must be a function, got undefined"],
		["codec", { decode: String }, "codec.encode must be a function, got undefined"],
		["clock", {}, "clock.now must be a function, got undefined"],
		["clock", { ...systemClock, clearInterval: 1 }, "clock.clearInterval must be a function, got 1"],
		["clock", { ...systemClock, monotonic: 1 }, "clock.monotonic must be a function, got 1"],
		["logger", { warn: "x" }, 'logger.warn must be a function, got "x"'],
	])("%s: %j", (name, value, message) => {
		expect(() => create({ [name]: value })).toThrow(invalid(message));
	});

	it("accepts methods inherited from a class", () => {
		class Backoff {
			delay() {
				return 5;
			}
		}
		expect(create({ backoff: new Backoff() }).options.backoff.delay(1)).toBe(5);
	});

	it("checks binaryType, unless a custom implementation may support more", () => {
		const native = (binaryType: string) =>
			new WebSocketClient("ws://x", undefined, { binaryType } as unknown as WebSocketClientOptions);
		expect(() => native("nodebuffer")).toThrow(invalid('binaryType must be "blob" or "arraybuffer", got "nodebuffer"'));
		expect(native("blob").options.binaryType).toBe("blob");
		expect(native("arraybuffer").options.binaryType).toBe("arraybuffer");
		const client = create({ binaryType: "nodebuffer" });
		expect(client.getBinaryType()).toBeNull();
		client.connect().catch(() => {});
		expect(MockWebSocket.last.binaryType).toBe("nodebuffer");
		expect(client.getBinaryType()).toBe("nodebuffer");
	});

	it.each([Number.NaN, -1, "50"])("sendAsync() and shutdown() reject the timeout %j", async (timeout) => {
		const error = { code: "INVALID_OPTIONS", message: expect.stringMatching(/^timeout must be/) };
		const client = create();
		await expect(client.sendAsync("x", { timeout: timeout as number })).rejects.toMatchObject(error);
		if (typeof timeout === "number") await expect(client.sendAsync("x", timeout)).rejects.toMatchObject(error);
		expect(client.getQueueSize()).toBe(0);
		await expect(client.shutdown(timeout as number)).rejects.toMatchObject(error);
		expect(client.state, "still closed").toEqual({ kind: "closed", reason: "client" });
	});

	it("rejects options that are not an object", () => {
		expect(() => new WebSocketClient("ws://x", undefined, "x" as never)).toThrow(
			invalid('options must be of type object, got "x"'),
		);
	});

	it.each(["notify", "close"])("accepts errorPolicy %s", (errorPolicy) => {
		expect(create({ errorPolicy }).options.errorPolicy).toBe(errorPolicy);
	});

	it("accepts null for no options", () => {
		expect(new WebSocketClient("ws://x", undefined, null as never).options.maxQueueSize).toBe(100);
	});

	it.each([null, "", undefined])("protocols %j opens the socket without a subprotocol", (protocols) => {
		const client = new WebSocketClient("ws://x", protocols as never, {
			WebSocketImpl: MockWebSocket as unknown as WebSocketConstructor,
		});
		client.connect().catch(() => {});
		expect(MockWebSocket.last.protocols).toBeUndefined();
		expect("protocols" in client).toBe(false);
	});

	it("treats undefined as not given, accepts valid values and ignores unknown keys", () => {
		const client = create({ heartbeatInterval: undefined, pingMessage: () => "ping", errorPolicy: "close", custom: 1 });
		expect(client.options.heartbeatInterval).toBe(0);
	});

	it("compares backoffMax with the base only when the base is given", () => {
		expect(() => create({ backoffBase: 500, backoffMax: 100 })).toThrow(
			invalid("backoffMax must be >= backoffBase (500), got 100"),
		);
		expect(create({ backoffMax: 100, backoffJitter: 0 }).options.backoff.delay(1)).toBe(100);
		expect(create({ backoffBase: 60_000, backoffJitter: 0 }).options.backoff.delay(3)).toBe(60_000);
		expect(create({ reconnectRetryTimeout: 60_000 }).options.backoffMax).toBe(60_000);
	});

	it("does not compare them when a custom backoff replaces both", () => {
		expect(() => create({ backoff: constantBackoff(10), backoffBase: 500, backoffMax: 100 })).not.toThrow();
	});
});

describe("backoff validation", () => {
	it.each([
		["base", "a number from 0 to 2147483647"],
		["max", "a number >= 0"],
		["jitter", "a number from 0 to 2147483647"],
		["maxAttempts", "a whole number >= 0 or Infinity"],
	])("exponentialBackoff checks %s", (name, expected) => {
		expect(() => exponentialBackoff({ [name]: Number.NaN })).toThrow(invalid(`${name} must be ${expected}, got NaN`));
	});

	it("exponentialBackoff rejects max below a given base", () => {
		expect(() => exponentialBackoff({ base: 10, max: 5 })).toThrow(invalid("max must be >= base (10), got 5"));
		expect(exponentialBackoff({ max: 5, jitter: 0 }).delay(1)).toBe(5);
	});

	it("constantBackoff checks its arguments", () => {
		expect(() => constantBackoff("1000" as never)).toThrow(
			invalid('delay must be a number from 0 to 2147483647, got "1000"'),
		);
		expect(() => constantBackoff(1, { jitter: -1 })).toThrow(WebSocketClientError);
		expect(() => constantBackoff(1, { maxAttempts: Number.NaN })).toThrow(WebSocketClientError);
	});

	it("never returns NaN or more than a timer supports", () => {
		const options = { maxAttempts: 0, jitter: 0 };
		expect(exponentialBackoff({ ...options, max: Number.POSITIVE_INFINITY }).delay(5000)).toBe(2 ** 31 - 1);
		expect(exponentialBackoff({ ...options, base: 0 }).delay(5000)).toBe(0);
		expect(constantBackoff(2 ** 31 - 1, { jitter: 1000, random: () => 0.9 }).delay(1)).toBe(2 ** 31 - 1);
	});

	it.each([Number.NaN, -1, undefined, "5"])("a custom delay() returning %s stops the client", (value) => {
		const client = create({ backoff: { delay: () => value } });
		client.connect().catch(() => {});
		MockWebSocket.last.simulateFailure();
		expect(client.state).toMatchObject({
			kind: "closed",
			reason: "fatal",
			error: { code: "RECONNECT_REJECTED", cause: { code: "INVALID_OPTIONS" } },
		});
	});

	it("caps a custom delay() at what a timer supports", () => {
		const client = create({ backoff: { delay: () => Number.POSITIVE_INFINITY } });
		client.connect().catch(() => {});
		MockWebSocket.last.simulateFailure();
		expect(client.state).toMatchObject({ kind: "waiting", delay: 2 ** 31 - 1 });
		client.close();
	});
});

describe("timeouts longer than a timer supports", () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	// Passes the delay on as it is, like a user-supplied clock might.
	const clock = {
		now: () => Date.now(),
		setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
		clearTimeout: (id: unknown) => clearTimeout(id as number),
		setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
		clearInterval: (id: unknown) => clearInterval(id as number),
	};

	it.each([2 ** 31, Number.POSITIVE_INFINITY])("sendAsync() with %d keeps waiting", async (timeout) => {
		const client = create({ clock });
		const settled = vi.fn();
		const sent = client.sendAsync("x", { timeout });
		sent.then(settled, settled);
		expect(vi.getTimerCount()).toBe(Number.isFinite(timeout) ? 1 : 0);
		await vi.advanceTimersByTimeAsync(1000);
		expect(settled).not.toHaveBeenCalled();
		client.connect().catch(() => {});
		MockWebSocket.last.simulateOpen();
		await expect(sent).resolves.toBeUndefined();
	});

	it.each([2 ** 31, Number.POSITIVE_INFINITY])("shutdown(%d) waits for the close event", async (timeout) => {
		const client = create({ clock });
		client.connect().catch(() => {});
		MockWebSocket.last.simulateOpen();
		const done = vi.fn();
		void client.shutdown(timeout).then(done);
		expect(vi.getTimerCount()).toBe(Number.isFinite(timeout) ? 1 : 0);
		await vi.advanceTimersByTimeAsync(1000);
		expect(done).not.toHaveBeenCalled();
		MockWebSocket.last.simulateClose(1000);
		await vi.advanceTimersByTimeAsync(0);
		expect(done).toHaveBeenCalledOnce();
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe("schemaCodec", () => {
	const Message = z.object({ user: z.object({ id: z.number() }), tag: z.string().default("none") });

	function open<In>(options: Record<string, unknown>) {
		const client = create<In>(options);
		const messages: unknown[] = [];
		const errors: WebSocketClientError[] = [];
		client.on("message", ({ data }) => messages.push(data));
		client.on("messageerror", ({ error }) => errors.push(error));
		client.connect().catch(() => {});
		MockWebSocket.last.simulateOpen();
		return { client, messages, errors, socket: MockWebSocket.last };
	}

	it("delivers the schema's output and reports the rest", () => {
		const { client, messages, errors, socket } = open({ codec: schemaCodec(Message) });
		socket.simulateMessage('{"user":{"id":1}}');
		socket.simulateMessage('{"user":{"id":"x"}}');
		socket.simulateMessage("{broken");
		socket.simulateMessage('{"user":{"id":2},"tag":"b"}');
		expect(messages).toEqual([
			{ user: { id: 1 }, tag: "none" },
			{ user: { id: 2 }, tag: "b" },
		]);
		expect(errors.map((error) => error.code)).toEqual(["DECODE", "DECODE"]);
		expect(errors[0]?.message).toMatch(/^Invalid message: user\.id: /);
		expect(errors[0]?.cause).toEqual([expect.objectContaining({ path: ["user", "id"] })]);
		expect(client.isConnected()).toBe(true);
		expect(logger.error).not.toHaveBeenCalled();
	});

	it("does not check outgoing messages", () => {
		const { client, socket } = open({ codec: schemaCodec(Message) });
		expect(client.send({ anything: true })).toBe(true);
		expect(socket.sent).toEqual(['{"anything":true}']);
	});

	it("wraps another codec", () => {
		const { messages, socket } = open({ codec: schemaCodec(z.string(), rawCodec()) });
		socket.simulateMessage('{"a":1}');
		expect(messages).toEqual(['{"a":1}']);
	});

	it("rejects asynchronous schemas, also when they fail", async () => {
		const { messages, errors, socket } = open({ codec: schemaCodec(z.string().refine(async () => false)) });
		const failing: StandardSchema<string> = {
			"~standard": { version: 1, vendor: "test", validate: () => Promise.reject(new Error("late")) },
		};
		socket.simulateMessage("a");
		expect(() => schemaCodec(failing).decode("a")).toThrow("Asynchronous schemas are not supported");
		await Promise.resolve();
		expect(messages).toEqual([]);
		expect(errors).toHaveLength(1);
	});

	it("reads object path segments", () => {
		const schema: StandardSchema = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: () => ({ issues: [{ message: "bad", path: [{ key: "a" }, 0] }, { message: "root" }] }),
			},
		};
		expect(() => schemaCodec(schema).decode("1")).toThrow("Invalid message: a.0: bad; root");
	});

	it("is a static only in the CommonJS and UMD entry", () => {
		expect((CjsDefault as unknown as { schemaCodec: unknown }).schemaCodec).toBe(schemaCodec);
	});
});

describe("messageerror", () => {
	const cause = new Error("no");
	const codec = {
		encode: String,
		decode: () => {
			throw cause;
		},
	};

	it("wraps what the codec threw and passes the event", () => {
		const client = create({ codec });
		const listener = vi.fn();
		client.on("messageerror", listener);
		client.connect().catch(() => {});
		MockWebSocket.last.simulateOpen();
		MockWebSocket.last.simulateMessage("raw");
		expect(listener).toHaveBeenCalledWith({
			error: expect.objectContaining({ code: "DECODE", message: "Failed to decode message: no", cause }),
			event: expect.objectContaining({ data: "raw" }),
		});
	});

	it("reports DECODE whatever kind of error the codec threw", () => {
		const other = new WebSocketClientError("TIMEOUT", "from the codec");
		const client = create({
			codec: {
				encode: String,
				decode: () => {
					throw other;
				},
			},
		});
		const listener = vi.fn();
		client.on("messageerror", listener);
		client.connect().catch(() => {});
		MockWebSocket.last.simulateOpen();
		MockWebSocket.last.simulateMessage("raw");
		expect(listener.mock.calls[0]?.[0].error).toMatchObject({ code: "DECODE", cause: other });
	});

	it("logs when nobody listens", () => {
		const client = create({ codec });
		client.connect().catch(() => {});
		MockWebSocket.last.simulateOpen();
		MockWebSocket.last.simulateMessage("raw");
		expect(logger.error).toHaveBeenCalledOnce();
	});
});
