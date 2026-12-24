import WebSocketClient, { WebSocketClientError, type WebSocketClientOptions } from "../index.ts";
import { MockWebSocket } from "./helpers/MockWebSocket.ts";

const URL = "ws://localhost:1234";
const silentLogger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function createClient<In = unknown, Out = unknown>(options: WebSocketClientOptions<In, Out> = {}) {
	// No cast: MockWebSocket satisfies the structural `WebSocketConstructor`.
	return new WebSocketClient<In, Out>(URL, undefined, {
		WebSocketImpl: MockWebSocket,
		logger: silentLogger,
		backoffJitter: 0,
		...options,
	});
}

async function connectOpen<I, O>(client: WebSocketClient<I, O>) {
	const promise = client.connect();
	MockWebSocket.last.simulateOpen();
	await promise;
	return MockWebSocket.last;
}

beforeEach(() => {
	vi.useFakeTimers();
	MockWebSocket.reset();
	for (const fn of Object.values(silentLogger)) fn.mockClear();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("sending without a queue (maxQueueSize: 0)", () => {
	it("sendAsync() sends directly while connected", async () => {
		const client = createClient<unknown, string>({ maxQueueSize: 0, parsedMessage: false });
		const ws = await connectOpen(client);
		await expect(client.sendAsync("x")).resolves.toBeUndefined();
		expect(ws.sent).toEqual(["x"]);
	});

	it("sendAsync() still rejects QUEUE_FULL while disconnected", async () => {
		const client = createClient({ maxQueueSize: 0 });
		await expect(client.sendAsync("x")).rejects.toMatchObject({ code: "QUEUE_FULL" });
	});

	it("sendAsync() rejects SERIALIZE on the direct path", async () => {
		const client = createClient<unknown, unknown>({ maxQueueSize: 0 });
		await connectOpen(client);
		const circular: Record<string, unknown> = {};
		circular.self = circular;
		await expect(client.sendAsync(circular)).rejects.toMatchObject({ code: "SERIALIZE" });
	});

	it("sendAsync() rejects SEND_FAILED when an open socket refuses the payload", async () => {
		const client = createClient<unknown, string>({ parsedMessage: false });
		const ws = await connectOpen(client);
		ws.throwOnSend = true;
		await expect(client.sendAsync("x")).rejects.toMatchObject({ code: "SEND_FAILED" });
		expect(client.getQueueSize()).toBe(0);
	});

	it("sendAsync() buffers when the direct write throws because the socket is going away", async () => {
		const client = createClient<unknown, string>({ parsedMessage: false });
		let ws = await connectOpen(client);
		ws.onSend = (_data, socket) => {
			socket.readyState = MockWebSocket.CLOSING;
			throw new Error("gone");
		};
		const sent = client.sendAsync("x");
		expect(client.getQueueSize()).toBe(1);
		ws.simulateFailure();
		await vi.advanceTimersByTimeAsync(1000);
		ws = MockWebSocket.last;
		ws.simulateOpen();
		await expect(sent).resolves.toBeUndefined();
		expect(ws.sent).toEqual(["x"]);
	});
});

describe("a payload the socket refuses", () => {
	it("does not block later messages on a healthy connection", async () => {
		const client = createClient<unknown, string>({ parsedMessage: false });
		client.send("bad");
		const awaited = client.sendAsync("bad");
		client.send("a");
		void client.connect();
		const ws = MockWebSocket.last;
		ws.onSend = (data) => {
			if (data === "bad") throw new TypeError("refused");
		};
		ws.simulateOpen();
		await expect(awaited).rejects.toMatchObject({ code: "SEND_FAILED" });
		expect(client.send("b")).toBe(true);
		expect(ws.sent).toEqual(["a", "b"]);
		expect(client.getQueueSize()).toBe(0);
	});

	it("rejects SharedArrayBuffer-backed data with SERIALIZE up front", async () => {
		const client = createClient();
		const shared = new Uint8Array(new SharedArrayBuffer(8));
		expect(client.send(shared)).toBe(false);
		await expect(client.sendAsync(shared)).rejects.toMatchObject({ code: "SERIALIZE" });
		expect(client.getQueueSize()).toBe(0);
	});
});

describe("detached (transferred) buffers", () => {
	function detached() {
		const ab = new ArrayBuffer(8);
		structuredClone(ab, { transfer: [ab] });
		return ab;
	}

	it.each([
		["ArrayBuffer", () => detached()],
		[
			"typed array",
			() => {
				const view = new Uint8Array(8); // created first, then its buffer is transferred
				structuredClone(view.buffer, { transfer: [view.buffer] });
				return view;
			},
		],
	])("%s: send() returns false and sendAsync() rejects SERIALIZE while offline", async (_name, make) => {
		const client = createClient();
		expect(client.send(make())).toBe(false);
		const result = client.sendAsync(make());
		expect(result).toBeInstanceOf(Promise);
		await expect(result).rejects.toMatchObject({ code: "SERIALIZE" });
		expect(client.getQueueSize()).toBe(0);
	});

	it("a custom codec returning one does not throw out of send()/sendAsync()", async () => {
		const client = createClient<unknown, unknown>({ codec: { encode: () => detached(), decode: (d) => d } });
		expect(client.send("x")).toBe(false);
		await expect(client.sendAsync("x")).rejects.toMatchObject({ code: "SERIALIZE" });
	});
});

describe("binary messages buffered while offline", () => {
	it("are copied, so reusing the buffer does not change what is sent", async () => {
		const client = createClient();
		const buf = new Uint8Array(1);
		buf[0] = 1;
		client.send(buf);
		buf[0] = 2;
		client.send(buf);
		const ab = new ArrayBuffer(1);
		new Uint8Array(ab)[0] = 7;
		const sent = client.sendAsync(ab);
		new Uint8Array(ab)[0] = 8;
		const ws = await connectOpen(client);
		await sent;
		const bytes = ws.sent.map((p) => [...new Uint8Array(ArrayBuffer.isView(p) ? p.buffer : (p as ArrayBuffer))]);
		expect(bytes).toEqual([[1], [2], [7]]);
	});

	it("are sent as-is (no copy) while connected", async () => {
		const client = createClient();
		const ws = await connectOpen(client);
		const buf = new Uint8Array([1, 2]);
		client.send(buf);
		expect(ws.sent[0]).toBe(buf);
	});
});

describe("unserializable messages while not connected", () => {
	it("send() returns false and sendAsync() rejects SERIALIZE while connecting", async () => {
		const client = createClient();
		void client.connect();
		const circular: Record<string, unknown> = {};
		circular.self = circular;
		expect(client.send(circular)).toBe(false);
		await expect(client.sendAsync(circular)).rejects.toMatchObject({ code: "SERIALIZE" });
		expect(client.getQueueSize()).toBe(0);
	});
});

describe("send() while the socket is closing", () => {
	it("buffers instead of writing to a CLOSING socket, and delivers after the reconnect", async () => {
		const client = createClient<unknown, string>({ parsedMessage: false });
		let ws = await connectOpen(client);
		ws.readyState = MockWebSocket.CLOSING; // server started the close handshake
		expect(client.send("save")).toBe(true);
		expect(client.getQueueSize()).toBe(1);
		expect(ws.sent).toEqual([]);

		ws.simulateClose(1001);
		await vi.advanceTimersByTimeAsync(1000);
		ws = MockWebSocket.last;
		ws.simulateOpen();
		expect(ws.sent).toEqual(["save"]);
	});
});

describe("backoff across connections that drop right after opening", () => {
	it("keeps counting attempts and gives up", async () => {
		const client = createClient({ backoffBase: 100, backoffMax: 10_000, reconnectRetryMaxNumber: 3 });
		const delays: number[] = [];
		const failed = vi.fn();
		client.on("reconnecting", ({ delay }) => delays.push(delay));
		client.on("reconnectfailed", failed);

		void client.connect();
		for (let i = 0; i < 4; i++) {
			const ws = MockWebSocket.last;
			ws.simulateOpen();
			await vi.advanceTimersByTimeAsync(50);
			ws.simulateClose(1011);
			await vi.advanceTimersByTimeAsync(10_000);
		}
		expect(delays).toEqual([100, 200, 400]);
		expect(failed).toHaveBeenCalledWith({ attempts: 3 });
		expect(client.state).toMatchObject({ kind: "closed", reason: "exhausted" });
	});

	it("starts over after a connection stayed open for resetBackoffAfter", async () => {
		const client = createClient({ backoffBase: 100, backoffMax: 10_000, resetBackoffAfter: 1000 });
		const delays: number[] = [];
		client.on("reconnecting", ({ delay }) => delays.push(delay));

		let ws = await connectOpen(client);
		ws.simulateClose(1011); // quick drop: attempt 1
		await vi.advanceTimersByTimeAsync(100);
		ws = MockWebSocket.last;
		ws.simulateOpen();
		ws.simulateClose(1011); // quick drop again: attempt 2
		await vi.advanceTimersByTimeAsync(200);
		ws = MockWebSocket.last;
		ws.simulateOpen();
		await vi.advanceTimersByTimeAsync(1000); // stable
		ws.simulateClose(1011); // back to attempt 1
		expect(delays).toEqual([100, 200, 100]);
	});

	it("resets on every open with resetBackoffAfter: 0", async () => {
		const client = createClient({ backoffBase: 100, resetBackoffAfter: 0 });
		const delays: number[] = [];
		client.on("reconnecting", ({ delay }) => delays.push(delay));
		let ws = await connectOpen(client);
		ws.simulateClose(1011);
		await vi.advanceTimersByTimeAsync(100);
		ws = MockWebSocket.last;
		ws.simulateOpen();
		ws.simulateClose(1011);
		expect(delays).toEqual([100, 100]);
	});

	it("a heartbeat timeout right after opening also continues the backoff", async () => {
		const client = createClient({
			backoffBase: 100,
			backoffMax: 10_000,
			heartbeatInterval: 10,
			heartbeatTimeout: 20,
			pingMessage: "ping",
		});
		const attempts: number[] = [];
		client.on("reconnecting", ({ attempt }) => attempts.push(attempt));
		await connectOpen(client);
		await vi.advanceTimersByTimeAsync(30); // heartbeat timeout → attempt 1
		await vi.advanceTimersByTimeAsync(100);
		MockWebSocket.last.simulateOpen();
		await vi.advanceTimersByTimeAsync(30); // again, within resetBackoffAfter → attempt 2
		expect(attempts).toEqual([1, 2]);
	});
});

describe("heartbeatTimeout without heartbeatInterval", () => {
	it("still reconnects a silent connection, exactly after the timeout", async () => {
		const client = createClient({ heartbeatTimeout: 15_000 });
		const onClose = vi.fn();
		client.on("close", onClose);
		const ws = await connectOpen(client);
		await vi.advanceTimersByTimeAsync(10_000);
		ws.simulateMessage("{}"); // activity restarts the timer
		await vi.advanceTimersByTimeAsync(14_999);
		expect(onClose).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ code: 1006, reason: "Heartbeat timeout" }));
	});
});

describe("statechange listeners that change the state", () => {
	it("close() from statechange(open) leaves no heartbeat timer and no open event", async () => {
		const client = createClient({ heartbeatInterval: 5000, pingMessage: "ping" });
		const onOpen = vi.fn();
		client.on("open", onOpen);
		client.on("statechange", ({ next }) => {
			if (next.kind === "open") client.close();
		});
		const connected = client.connect();
		const ws = MockWebSocket.last;
		ws.simulateOpen();
		await expect(connected).rejects.toMatchObject({ code: "CLOSED_BY_CLIENT" });
		ws.simulateClose(1000);
		expect(onOpen).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("restart() from statechange(open) keeps connect() pending until the new socket opens", async () => {
		const client = createClient();
		let restarted = false;
		client.on("statechange", ({ next }) => {
			if (next.kind === "open" && !restarted) {
				restarted = true;
				client.restart();
			}
		});
		const connected = vi.fn();
		void client.connect().then(connected);
		MockWebSocket.last.simulateOpen();
		await vi.advanceTimersByTimeAsync(0);
		expect(client.state.kind).toBe("connecting");
		expect(connected).not.toHaveBeenCalled();
		MockWebSocket.last.simulateOpen();
		await vi.advanceTimersByTimeAsync(0);
		expect(connected).toHaveBeenCalled();
	});

	it("connect() from statechange(closed) after a fatal error is not rejected with it", async () => {
		let throwOnce = true;
		class FlakyWebSocket extends MockWebSocket {
			constructor(url: string, protocols?: string | string[]) {
				if (throwOnce) {
					throwOnce = false;
					throw new Error("bad url");
				}
				super(url, protocols);
			}
		}
		const client = createClient({ WebSocketImpl: FlakyWebSocket });
		let retry: Promise<void> | undefined;
		client.on("statechange", ({ next }) => {
			if (next.kind === "closed" && !retry) retry = client.connect();
		});
		await expect(client.connect()).rejects.toMatchObject({ code: "INVALID_SOCKET" });
		MockWebSocket.last.simulateOpen();
		await expect(retry).resolves.toBeUndefined();
	});
});

describe("user callbacks that throw", () => {
	const boom = () => {
		throw new Error("boom");
	};

	it.each([
		["reconnectPolicy", { reconnectPolicy: boom }],
		["backoff.delay", { backoff: { delay: boom } }],
	])("%s: the client stops cleanly instead of staying open on a dead socket", async (_name, options) => {
		const client = createClient(options);
		const onClose = vi.fn();
		client.on("close", onClose);
		const ws = await connectOpen(client);
		expect(() => ws.simulateClose(1006)).not.toThrow();
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(client.isConnected()).toBe(false);
		expect(client.state).toMatchObject({
			kind: "closed",
			reason: "fatal",
			error: { code: "RECONNECT_REJECTED", cause: new Error("boom") },
		});
	});

	it("pingMessage: is logged and the connection stays up", async () => {
		const client = createClient({ heartbeatInterval: 10, pingMessage: boom });
		await connectOpen(client);
		await vi.advanceTimersByTimeAsync(10);
		expect(silentLogger.warn).toHaveBeenCalled();
		expect(client.isConnected()).toBe(true);
	});
});

describe("synthetic close events", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("are real CloseEvents where the global exists, plain objects otherwise", async () => {
		class FakeCloseEvent extends Event {
			code: number;
			reason: string;
			constructor(type: string, init: { code: number; reason: string }) {
				super(type);
				this.code = init.code;
				this.reason = init.reason;
			}
		}
		const client = createClient();
		const onClose = vi.fn();
		client.on("close", onClose);
		await connectOpen(client);
		vi.stubGlobal("CloseEvent", FakeCloseEvent);
		client.restart();
		const expected = { type: "close", code: 1000, reason: "Client restart", target: null };
		expect(onClose.mock.calls[0]?.[0]).toBeInstanceOf(FakeCloseEvent);
		expect(onClose.mock.calls[0]?.[0]).toMatchObject(expected);
		vi.stubGlobal("CloseEvent", undefined);
		client.restart();
		expect(onClose.mock.calls[1]?.[0]).toMatchObject(expected);
	});
});

describe("giving up", () => {
	it.each(["close", "statechange"] as const)(
		"does not report reconnectfailed when a %s listener already reconnected",
		async (type) => {
			const client = createClient({ backoffBase: 10, reconnectRetryMaxNumber: 1 });
			const failed = vi.fn();
			client.on("reconnectfailed", failed);
			client.on(type, () => {
				if (client.state.kind === "closed") void client.connect();
			});
			void client.connect();
			MockWebSocket.last.simulateFailure();
			await vi.advanceTimersByTimeAsync(10);
			MockWebSocket.last.simulateFailure();
			expect(client.state.kind).toBe("connecting");
			expect(failed).not.toHaveBeenCalled();
		},
	);

	it("retryNumber is the next attempt inside close listeners, and 0 after giving up", async () => {
		const client = createClient({ backoffBase: 10, backoffMax: 10, reconnectRetryMaxNumber: 2 });
		const seen: number[] = [];
		client.on("close", () => seen.push(client.retryNumber));
		void client.connect();
		for (let i = 0; i < 3; i++) {
			MockWebSocket.last.simulateFailure();
			await vi.advanceTimersByTimeAsync(10);
		}
		expect(seen).toEqual([1, 2, 0]);
		expect(client.retryNumber).toBe(0);
		expect(client.state).toMatchObject({ kind: "closed", reason: "exhausted" });
	});
});

describe("sending after the client gave up", () => {
	it("send() returns false and sendAsync() rejects with the stop reason", async () => {
		const client = createClient({ backoffBase: 1, reconnectRetryMaxNumber: 1 });
		void client.connect();
		MockWebSocket.last.simulateFailure();
		await vi.advanceTimersByTimeAsync(1);
		MockWebSocket.last.simulateFailure();
		expect(client.state).toMatchObject({ kind: "closed", reason: "exhausted" });

		expect(client.send("x")).toBe(false);
		await expect(client.sendAsync("x", { timeout: 0 })).rejects.toMatchObject({ code: "RECONNECT_EXHAUSTED" });
	});

	it("rejects RECONNECT_REJECTED when the policy stopped reconnecting", async () => {
		const client = createClient({ reconnectPolicy: () => false });
		const ws = await connectOpen(client);
		ws.simulateClose(4001);
		const error = await client.sendAsync("x").catch((e: unknown) => e);
		expect(error).toBeInstanceOf(WebSocketClientError);
		expect(error).toMatchObject({ code: "RECONNECT_REJECTED" });
	});

	it("accepts messages again after connect()", async () => {
		const client = createClient<unknown, string>({ reconnectPolicy: () => false, parsedMessage: false });
		let ws = await connectOpen(client);
		ws.simulateClose(4001);
		ws = await connectOpen(client);
		expect(client.send("x")).toBe(true);
		expect(ws.sent).toEqual(["x"]);
	});
});

describe("connect() or restart() while closing", () => {
	it("close() then connect() reports close for the dropped socket, once, with the close code", async () => {
		const client = createClient();
		const onClose = vi.fn();
		client.on("close", onClose);
		await connectOpen(client);
		client.close(4000, "bye");
		void client.connect();
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(onClose.mock.calls[0]?.[0]).toMatchObject({ code: 4000, reason: "bye" });
		expect(client.state.kind).toBe("connecting");
	});

	it("shutdown() resolves when connect() replaces the closing socket, without waiting for its timeout", async () => {
		const client = createClient();
		await connectOpen(client);
		const done = vi.fn();
		void client.shutdown(5000).then(done);
		void client.connect();
		await vi.advanceTimersByTimeAsync(0);
		expect(done).toHaveBeenCalled();
	});

	it("restart() while closing also reports close and resolves shutdown()", async () => {
		const client = createClient();
		const onClose = vi.fn();
		client.on("close", onClose);
		await connectOpen(client);
		const done = vi.fn();
		void client.shutdown(5000).then(done);
		client.restart();
		await vi.advanceTimersByTimeAsync(0);
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(done).toHaveBeenCalled();
	});

	it("shutdown() called from a close listener waits for the new socket's close", async () => {
		const client = createClient();
		await connectOpen(client);
		const done = vi.fn();
		let called = false;
		client.on("close", () => {
			if (called) return;
			called = true;
			void client.shutdown(5000).then(done);
		});
		client.restart();
		await vi.advanceTimersByTimeAsync(0);
		expect(client.state.kind).toBe("closing");
		expect(done).not.toHaveBeenCalled();
		MockWebSocket.last.simulateClose(1000);
		await vi.advanceTimersByTimeAsync(0);
		expect(done).toHaveBeenCalled();
	});

	it("restart() after close() reports the close() code, not Client restart", async () => {
		const client = createClient();
		const onClose = vi.fn();
		client.on("close", onClose);
		await connectOpen(client);
		client.close(4000, "bye");
		client.restart();
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(onClose.mock.calls[0]?.[0]).toMatchObject({ code: 4000, reason: "bye" });
	});

	it("restart() while waiting emits no close (there is no socket)", async () => {
		const client = createClient({ backoffBase: 1000 });
		const ws = await connectOpen(client);
		ws.simulateFailure();
		const onClose = vi.fn();
		client.on("close", onClose);
		client.restart();
		expect(onClose).not.toHaveBeenCalled();
		expect(client.state.kind).toBe("connecting");
	});
});

describe("legacy reconnectRetryTimeout: 0", () => {
	it("still means no reconnect", async () => {
		const client = createClient({ reconnectRetryTimeout: 0 });
		const ws = await connectOpen(client);
		ws.simulateClose(1006);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(MockWebSocket.instances).toHaveLength(1);
		expect(client.state).toMatchObject({ kind: "closed", reason: "policy" });
	});

	it("is ignored when backoffBase or backoff is given", async () => {
		const client = createClient({ reconnectRetryTimeout: 0, backoffBase: 10 });
		const ws = await connectOpen(client);
		ws.simulateClose(1006);
		await vi.advanceTimersByTimeAsync(10);
		expect(MockWebSocket.instances).toHaveLength(2);
	});
});

describe("once() + off()", () => {
	it("off() with the same function cancels a once() listener", async () => {
		const client = createClient();
		const onOpen = vi.fn();
		client.once("open", onOpen);
		client.off("open", onOpen);
		await connectOpen(client);
		expect(onOpen).not.toHaveBeenCalled();
	});
});
