import WebSocketClient, { type WebSocketClientOptions, type WebSocketConstructor } from "../index";
import { MockWebSocket } from "./helpers/MockWebSocket";

const URL = "ws://localhost:1234";
const silentLogger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function createClient(options: WebSocketClientOptions = {}, protocols?: string | string[]) {
	return new WebSocketClient(URL, protocols, {
		WebSocketImpl: MockWebSocket as unknown as WebSocketConstructor,
		logger: silentLogger,
		backoffJitter: 0,
		...options,
	});
}

/** Connect and open; returns the open mock socket. */
async function connectOpen(client: WebSocketClient) {
	const promise = client.connect();
	const ws = MockWebSocket.last;
	ws.simulateOpen();
	await promise;
	return ws;
}

beforeEach(() => {
	vi.useFakeTimers();
	MockWebSocket.reset();
	for (const fn of Object.values(silentLogger)) fn.mockClear();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("construction & options", () => {
	it("applies defaults", () => {
		const client = new WebSocketClient(URL);
		expect(client.url).toBe(URL);
		expect(client.protocols).toBeUndefined();
		expect(client.options).toMatchObject({
			shouldReconnect: true,
			reconnectRetryMaxNumber: 10,
			parsedMessage: true,
			debug: false,
			maxQueueSize: 100,
			backoffBase: 1000,
			backoffMax: 30000,
			errorPolicy: "notify",
		});
	});

	it("maps legacy reconnectRetryTimeout to backoffBase", () => {
		expect(new WebSocketClient(URL, undefined, { reconnectRetryTimeout: 250 }).options.backoffBase).toBe(250);
		expect(
			new WebSocketClient(URL, undefined, { reconnectRetryTimeout: 250, backoffBase: 50 }).options.backoffBase,
		).toBe(50);
	});

	it("ignores explicitly undefined options", () => {
		const options = { maxQueueSize: undefined } as unknown as WebSocketClientOptions;
		expect(new WebSocketClient(URL, undefined, options).options.maxQueueSize).toBe(100);
	});

	it("add*Handler setters ignore undefined", () => {
		const client = createClient();
		const onOpen = vi.fn();
		client.addOnOpenHandler(onOpen);
		client.addOnOpenHandler(undefined);
		expect(client.onOpen).toBe(onOpen);
	});
});

describe("getters", () => {
	it("return null before connecting", () => {
		const client = createClient();
		expect(client.getCurrentState()).toBeNull();
		expect(client.getBinaryType()).toBeNull();
		expect(client.getBufferedAmount()).toBeNull();
		expect(client.getExtensions()).toBeNull();
		expect(client.getProtocol()).toBeNull();
		expect(client.getUrl()).toBeNull();
		expect(client.isConnected()).toBe(false);
		expect(client.isConnecting()).toBe(false);
	});

	it("reflect the socket", async () => {
		const client = createClient({ binaryType: "arraybuffer" });
		void client.connect();
		expect(client.getCurrentState()).toBe("CONNECTING");
		expect(client.isConnecting()).toBe(true);
		MockWebSocket.last.simulateOpen();
		expect(client.getCurrentState()).toBe("OPEN");
		expect(client.isConnected()).toBe(true);
		expect(client.getBinaryType()).toBe("arraybuffer");
		expect(client.getUrl()).toBe(URL);
		expect(client.getBufferedAmount()).toBe(0);
		expect(client.getProtocol()).toBe("");
		expect(client.getExtensions()).toBe("");
	});
});

describe("connect()", () => {
	it("passes url and protocols to the implementation", () => {
		const client = createClient({}, ["a", "b"]);
		void client.connect();
		expect(MockWebSocket.last.url).toBe(URL);
		expect(MockWebSocket.last.protocols).toEqual(["a", "b"]);
	});

	it("falls back to the global WebSocket", () => {
		vi.stubGlobal("WebSocket", MockWebSocket);
		const client = new WebSocketClient(URL, undefined, { logger: silentLogger });
		void client.connect();
		expect(MockWebSocket.instances).toHaveLength(1);
	});

	it("rejects when no implementation exists", async () => {
		vi.stubGlobal("WebSocket", undefined);
		const client = new WebSocketClient(URL, undefined, { logger: silentLogger });
		await expect(client.connect()).rejects.toThrow(/No WebSocket implementation/);
	});

	it("works without a global WebSocket when WebSocketImpl is given (Node.js)", async () => {
		vi.stubGlobal("WebSocket", undefined);
		const client = createClient();
		const ws = await connectOpen(client);
		expect(client.isConnected()).toBe(true);
		expect(client.send("hi")).toBe(true);
		expect(ws.sent).toEqual(["hi"]);
	});

	it("resolves on open", async () => {
		const client = createClient();
		const promise = client.connect();
		MockWebSocket.last.simulateOpen();
		await expect(promise).resolves.toBeUndefined();
	});

	it("rejects when the attempt fails, and keeps reconnecting", async () => {
		const client = createClient({ backoffBase: 100 });
		const promise = client.connect();
		MockWebSocket.last.simulateFailure();
		await expect(promise).rejects.toThrow(/closed before opening/);
		await vi.advanceTimersByTimeAsync(100);
		expect(MockWebSocket.instances).toHaveLength(2);
	});

	it("does not cause unhandled rejections when the promise is ignored", async () => {
		const client = createClient({ shouldReconnect: false });
		client.connect();
		MockWebSocket.last.simulateFailure();
		await vi.advanceTimersByTimeAsync(0);
	});

	it("reuses a pending attempt instead of opening a second socket", async () => {
		const client = createClient();
		const first = client.connect();
		const second = client.connect();
		expect(MockWebSocket.instances).toHaveLength(1);
		MockWebSocket.last.simulateOpen();
		await expect(Promise.all([first, second])).resolves.toBeDefined();
	});

	it("resolves immediately when already open", async () => {
		const client = createClient();
		await connectOpen(client);
		await client.connect();
		expect(MockWebSocket.instances).toHaveLength(1);
	});

	it("rejects and does not retry when the constructor throws", async () => {
		class Throwing {
			constructor() {
				throw new SyntaxError("Invalid URL");
			}
		}
		const before = MockWebSocket.instances.length;
		const client = createClient({ WebSocketImpl: Throwing as unknown as WebSocketConstructor });
		await expect(client.connect()).rejects.toThrow("Invalid URL");
		await vi.advanceTimersByTimeAsync(60_000);
		expect(MockWebSocket.instances.length).toBe(before);
		expect(client.webSocket).toBeUndefined();
	});

	it("can connect again manually after a failed attempt", () => {
		const client = createClient({ shouldReconnect: false });
		void client.connect();
		MockWebSocket.last.simulateFailure();
		void client.connect();
		expect(MockWebSocket.instances).toHaveLength(2);
	});
});

describe("automatic reconnect", () => {
	it("reconnects when the server is unreachable (error + close)", async () => {
		const client = createClient({ backoffBase: 100 });
		void client.connect();
		MockWebSocket.last.simulateFailure();
		await vi.advanceTimersByTimeAsync(100);
		expect(MockWebSocket.instances).toHaveLength(2);
	});

	it("reconnects when an open connection drops", async () => {
		const client = createClient({ backoffBase: 100 });
		const ws = await connectOpen(client);
		ws.simulateFailure();
		await vi.advanceTimersByTimeAsync(100);
		expect(MockWebSocket.instances).toHaveLength(2);
	});

	it("uses exponential backoff capped at backoffMax", async () => {
		const client = createClient({ backoffBase: 100, backoffMax: 300, reconnectRetryMaxNumber: 0 });
		void client.connect();
		const expectedDelays = [100, 200, 300, 300];
		for (const [index, delay] of expectedDelays.entries()) {
			MockWebSocket.last.simulateFailure();
			await vi.advanceTimersByTimeAsync(delay - 1);
			expect(MockWebSocket.instances).toHaveLength(index + 1);
			await vi.advanceTimersByTimeAsync(1);
			expect(MockWebSocket.instances).toHaveLength(index + 2);
		}
	});

	it("adds jitter to the delay", async () => {
		vi.spyOn(Math, "random").mockReturnValue(0.5);
		const client = createClient({ backoffBase: 100, backoffJitter: 50 });
		void client.connect();
		MockWebSocket.last.simulateFailure();
		await vi.advanceTimersByTimeAsync(124);
		expect(MockWebSocket.instances).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(MockWebSocket.instances).toHaveLength(2);
	});

	it("gives up after reconnectRetryMaxNumber and calls onReconnectFailed", async () => {
		const onReconnectFailed = vi.fn();
		const client = createClient({ backoffBase: 10, reconnectRetryMaxNumber: 3 });
		client.addOnReconnectFailedHandler(onReconnectFailed);
		void client.connect();
		for (let i = 0; i < 4; i++) {
			MockWebSocket.last.simulateFailure();
			await vi.advanceTimersByTimeAsync(10_000);
		}
		expect(MockWebSocket.instances).toHaveLength(4);
		expect(onReconnectFailed).toHaveBeenCalledWith(3);
	});

	it("treats reconnectRetryMaxNumber 0 as unlimited", async () => {
		const client = createClient({ backoffBase: 1, backoffMax: 1, reconnectRetryMaxNumber: 0 });
		void client.connect();
		for (let i = 0; i < 20; i++) {
			MockWebSocket.last.simulateFailure();
			await vi.advanceTimersByTimeAsync(1);
		}
		expect(MockWebSocket.instances).toHaveLength(21);
	});

	it("resets the retry counter after a successful open", async () => {
		const client = createClient({ backoffBase: 100 });
		void client.connect();
		MockWebSocket.last.simulateFailure();
		await vi.advanceTimersByTimeAsync(100);
		MockWebSocket.last.simulateFailure();
		await vi.advanceTimersByTimeAsync(200);
		expect(client.retryNumber).toBe(2);
		MockWebSocket.last.simulateOpen();
		expect(client.retryNumber).toBe(0);
	});

	it("does not reconnect when shouldReconnect is false", async () => {
		const client = createClient({ shouldReconnect: false });
		const ws = await connectOpen(client);
		ws.simulateClose();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(MockWebSocket.instances).toHaveLength(1);
	});

	it("respects shouldReconnectOnClose", async () => {
		const client = createClient({ backoffBase: 10, shouldReconnectOnClose: (event) => event.code < 4000 });
		let ws = await connectOpen(client);
		ws.simulateClose(1006);
		await vi.advanceTimersByTimeAsync(10);
		expect(MockWebSocket.instances).toHaveLength(2);
		ws = MockWebSocket.last;
		ws.simulateOpen();
		ws.simulateClose(4001, "banned");
		await vi.advanceTimersByTimeAsync(60_000);
		expect(MockWebSocket.instances).toHaveLength(2);
	});

	it("errorPolicy 'notify' only notifies", async () => {
		const onError = vi.fn();
		const client = createClient();
		client.addOnErrorHandler(onError);
		const ws = await connectOpen(client);
		ws.simulateError();
		expect(onError).toHaveBeenCalledTimes(1);
		expect(ws.closeCalls).toHaveLength(0);
	});

	it("errorPolicy 'close' closes the socket and then reconnects", async () => {
		const client = createClient({ errorPolicy: "close", backoffBase: 10 });
		const ws = await connectOpen(client);
		ws.simulateError();
		expect(ws.closeCalls).toHaveLength(1);
		ws.simulateClose();
		await vi.advanceTimersByTimeAsync(10);
		expect(MockWebSocket.instances).toHaveLength(2);
	});
});

describe("close()", () => {
	it("closes without reconnecting and reports the real close event", async () => {
		const onClose = vi.fn();
		const client = createClient({ backoffBase: 10 });
		client.addOnCloseHandler(onClose);
		const ws = await connectOpen(client);
		client.close(false, 1000, "bye");
		expect(ws.closeCalls).toEqual([{ code: 1000, reason: "bye" }]);
		ws.simulateClose(1000, "bye");
		await vi.advanceTimersByTimeAsync(60_000);
		expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ code: 1000 }));
		expect(MockWebSocket.instances).toHaveLength(1);
	});

	it("cancels a pending reconnect", async () => {
		const client = createClient({ backoffBase: 100 });
		const ws = await connectOpen(client);
		ws.simulateFailure();
		client.close();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(MockWebSocket.instances).toHaveLength(1);
	});

	it("rejects a pending connect()", async () => {
		const client = createClient();
		const promise = client.connect();
		client.close();
		await expect(promise).rejects.toThrow(/closed by client/);
	});

	it("does not make the client unusable", async () => {
		const client = createClient();
		const ws = await connectOpen(client);
		client.close();
		ws.simulateClose(1000);
		await connectOpen(client);
		expect(client.isConnected()).toBe(true);
		expect(client.send("again")).toBe(true);
	});

	it("closePermanently() is an alias", async () => {
		const client = createClient({ backoffBase: 10 });
		const ws = await connectOpen(client);
		client.closePermanently();
		ws.simulateClose(1000);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(MockWebSocket.instances).toHaveLength(1);
	});

	it("close(true) restarts (legacy)", async () => {
		const client = createClient();
		await connectOpen(client);
		client.close(true);
		expect(MockWebSocket.instances).toHaveLength(2);
	});
});

describe("shutdown()", () => {
	it("resolves once the close event arrives", async () => {
		const client = createClient();
		const ws = await connectOpen(client);
		let done = false;
		const promise = client.shutdown().then(() => {
			done = true;
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(done).toBe(false);
		ws.simulateClose(1000);
		await promise;
		expect(done).toBe(true);
	});

	it("resolves after the timeout if no close event arrives", async () => {
		const client = createClient();
		await connectOpen(client);
		const promise = client.shutdown(500);
		await vi.advanceTimersByTimeAsync(500);
		await expect(promise).resolves.toBeUndefined();
	});

	it("resolves immediately without a socket", async () => {
		await expect(createClient().shutdown()).resolves.toBeUndefined();
	});
});

describe("restart()", () => {
	it("replaces the socket immediately and reports a synthetic close", async () => {
		const onClose = vi.fn();
		const client = createClient();
		client.addOnCloseHandler(onClose);
		const old = await connectOpen(client);
		client.restart();
		expect(old.closeCalls).toHaveLength(1);
		expect(old.onclose).toBeNull();
		expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ code: 1000, reason: "Client restart" }));
		expect(MockWebSocket.instances).toHaveLength(2);
		expect(client.webSocket).toBe(MockWebSocket.last);
	});

	it("does not leave the client in restart mode", async () => {
		const client = createClient({ backoffBase: 10 });
		await connectOpen(client);
		client.restart();
		const ws = MockWebSocket.last;
		ws.simulateOpen();
		client.close();
		ws.simulateClose(1000);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(MockWebSocket.instances).toHaveLength(2);
	});

	it("ignores events from the replaced socket", async () => {
		const onMessage = vi.fn();
		const client = createClient();
		client.addOnMessageHandler(onMessage);
		const old = await connectOpen(client);
		const handler = old.onmessage;
		client.restart();
		handler?.({ data: "stale" } as MessageEvent);
		expect(onMessage).not.toHaveBeenCalled();
	});
});

describe("receiving", () => {
	it("parses JSON strings", async () => {
		const onMessage = vi.fn();
		const client = createClient();
		client.addOnMessageHandler(onMessage);
		const ws = await connectOpen(client);
		ws.simulateMessage('{"a":1}');
		expect(onMessage).toHaveBeenCalledWith({ a: 1 }, expect.objectContaining({ data: '{"a":1}' }));
	});

	it("delivers non-JSON strings as-is", async () => {
		const onMessage = vi.fn();
		const client = createClient();
		client.addOnMessageHandler(onMessage);
		const ws = await connectOpen(client);
		ws.simulateMessage("plain text");
		expect(onMessage).toHaveBeenCalledWith("plain text", expect.anything());
	});

	it("does not parse when parsedMessage is false", async () => {
		const onMessage = vi.fn();
		const client = createClient({ parsedMessage: false });
		client.addOnMessageHandler(onMessage);
		const ws = await connectOpen(client);
		ws.simulateMessage('{"a":1}');
		expect(onMessage).toHaveBeenCalledWith('{"a":1}', expect.anything());
	});

	it("passes binary data through", async () => {
		const onMessage = vi.fn();
		const client = createClient();
		client.addOnMessageHandler(onMessage);
		const ws = await connectOpen(client);
		const buffer = new ArrayBuffer(4);
		ws.simulateMessage(buffer);
		expect(onMessage).toHaveBeenCalledWith(buffer, expect.anything());
	});
});

describe("send()", () => {
	it("sends strings as-is and JSON-encodes other values", async () => {
		const client = createClient();
		const ws = await connectOpen(client);
		client.send("hello");
		client.send({ a: 1 });
		client.send(42);
		expect(ws.sent).toEqual(["hello", '{"a":1}', "42"]);
	});

	it("sends binary data as-is", async () => {
		const client = createClient();
		const ws = await connectOpen(client);
		const buffer = new ArrayBuffer(2);
		const view = new Uint8Array([1, 2]);
		client.send(buffer);
		client.send(view);
		expect(ws.sent[0]).toBe(buffer);
		expect(ws.sent[1]).toBe(view);
	});

	it("returns false for unserializable values", async () => {
		const client = createClient();
		await connectOpen(client);
		const circular: Record<string, unknown> = {};
		circular.self = circular;
		expect(client.send(undefined)).toBe(false);
		expect(client.send(circular)).toBe(false);
	});

	it("returns false when the socket throws", async () => {
		const client = createClient();
		const ws = await connectOpen(client);
		ws.throwOnSend = true;
		expect(client.send("x")).toBe(false);
	});

	it("buffers while connecting and flushes in order on open, before onOpen messages", async () => {
		const client = createClient();
		client.addOnOpenHandler(() => client.send("from-onOpen"));
		expect(client.send("queued-1")).toBe(true);
		void client.connect();
		expect(client.send("queued-2")).toBe(true);
		expect(client.getQueueSize()).toBe(2);
		MockWebSocket.last.simulateOpen();
		expect(MockWebSocket.last.sent).toEqual(["queued-1", "queued-2", "from-onOpen"]);
		expect(client.getQueueSize()).toBe(0);
	});

	it("buffers across reconnects", async () => {
		const client = createClient({ backoffBase: 10 });
		const ws = await connectOpen(client);
		ws.simulateFailure();
		client.send("while-down");
		await vi.advanceTimersByTimeAsync(10);
		MockWebSocket.last.simulateOpen();
		expect(MockWebSocket.last.sent).toEqual(["while-down"]);
	});

	it("drops messages when the queue is full", () => {
		const client = createClient({ maxQueueSize: 2 });
		expect(client.send(1)).toBe(true);
		expect(client.send(2)).toBe(true);
		expect(client.send(3)).toBe(false);
	});

	it("does not buffer when maxQueueSize is 0", () => {
		expect(createClient({ maxQueueSize: 0 }).send("x")).toBe(false);
	});

	it("drops messages after close()", async () => {
		const client = createClient();
		await connectOpen(client);
		client.close();
		expect(client.send("x")).toBe(false);
	});

	it("keeps a queued message when sending it fails and retries on the next open", async () => {
		const client = createClient({ backoffBase: 10 });
		client.send("important");
		void client.connect();
		const ws = MockWebSocket.last;
		ws.onSend = (_data, socket) => {
			socket.readyState = MockWebSocket.CLOSING; // the connection died under us
			throw new Error("gone");
		};
		ws.simulateOpen();
		expect(client.getQueueSize()).toBe(1);
		ws.simulateFailure();
		await vi.advanceTimersByTimeAsync(10);
		MockWebSocket.last.simulateOpen();
		expect(MockWebSocket.last.sent).toEqual(["important"]);
	});

	it("rejects unserializable messages while offline too, without blocking the rest", async () => {
		const client = createClient();
		const circular: Record<string, unknown> = {};
		circular.self = circular;
		expect(client.send(undefined)).toBe(false);
		expect(client.send(circular)).toBe(false);
		expect(client.getQueueSize()).toBe(0);
		client.send("ok");
		await connectOpen(client);
		expect(MockWebSocket.last.sent).toEqual(["ok"]);
	});
});

describe("sendAsync()", () => {
	it("resolves immediately when open", async () => {
		const client = createClient();
		const ws = await connectOpen(client);
		await expect(client.sendAsync("x")).resolves.toBeUndefined();
		expect(ws.sent).toEqual(["x"]);
	});

	it("resolves once the queued message is sent", async () => {
		const client = createClient();
		const promise = client.sendAsync({ hello: "world" });
		void client.connect();
		MockWebSocket.last.simulateOpen();
		await expect(promise).resolves.toBeUndefined();
		expect(MockWebSocket.last.sent).toEqual(['{"hello":"world"}']);
	});

	it("rejects on timeout and removes the message from the queue", async () => {
		const client = createClient();
		const promise = client.sendAsync("x", 1000);
		const assertion = expect(promise).rejects.toThrow("sendAsync timeout");
		await vi.advanceTimersByTimeAsync(1000);
		await assertion;
		expect(client.getQueueSize()).toBe(0);
	});

	it("rejects on close()", async () => {
		const client = createClient();
		const promise = client.sendAsync("x");
		client.close();
		await expect(promise).rejects.toThrow(/closed by client/);
	});

	it("rejects after close()", async () => {
		const client = createClient();
		client.close();
		await expect(client.sendAsync("x")).rejects.toThrow(/closed by client/);
	});

	it("rejects on serialization failure", async () => {
		const client = createClient();
		await connectOpen(client);
		await expect(client.sendAsync(undefined)).rejects.toMatchObject({
			code: "SERIALIZE",
			cause: expect.any(TypeError),
		});
	});

	it("rejects when the queue is full", async () => {
		const client = createClient({ maxQueueSize: 0 });
		await expect(client.sendAsync("x")).rejects.toThrow("Outgoing queue full");
	});

	it("rejects when reconnect attempts are exhausted", async () => {
		const client = createClient({ backoffBase: 10, reconnectRetryMaxNumber: 1 });
		void client.connect();
		const promise = client.sendAsync("x", 0);
		const assertion = expect(promise).rejects.toThrow("Reconnect attempts exhausted");
		MockWebSocket.last.simulateFailure();
		await vi.advanceTimersByTimeAsync(10);
		MockWebSocket.last.simulateFailure();
		await assertion;
	});
});

describe("heartbeat", () => {
	it("reconnects when nothing is received within heartbeatTimeout", async () => {
		const onClose = vi.fn();
		const client = createClient({ heartbeatInterval: 1000, heartbeatTimeout: 2500, backoffBase: 10 });
		client.addOnCloseHandler(onClose);
		const old = await connectOpen(client);
		await vi.advanceTimersByTimeAsync(3000);
		expect(old.closeCalls).toHaveLength(1);
		expect(onClose).toHaveBeenCalledWith(expect.objectContaining({ code: 1006, reason: "Heartbeat timeout" }));
		await vi.advanceTimersByTimeAsync(10);
		expect(MockWebSocket.instances).toHaveLength(2);
	});

	it("stays connected while messages arrive", async () => {
		const client = createClient({ heartbeatInterval: 1000, heartbeatTimeout: 2500 });
		const ws = await connectOpen(client);
		for (let i = 0; i < 10; i++) {
			await vi.advanceTimersByTimeAsync(1000);
			ws.simulateMessage("pong");
		}
		expect(ws.closeCalls).toHaveLength(0);
		expect(MockWebSocket.instances).toHaveLength(1);
	});

	it("sends pingMessage (string or function) on every tick", async () => {
		const client = createClient({ heartbeatInterval: 1000, pingMessage: () => "ping" });
		const ws = await connectOpen(client);
		await vi.advanceTimersByTimeAsync(3000);
		expect(ws.sent).toEqual(["ping", "ping", "ping"]);

		const client2 = createClient({ heartbeatInterval: 500, pingMessage: "p" });
		const ws2 = await connectOpen(client2);
		await vi.advanceTimersByTimeAsync(1000);
		expect(ws2.sent).toEqual(["p", "p"]);
	});

	it("stops after close()", async () => {
		const client = createClient({ heartbeatInterval: 1000, pingMessage: "ping" });
		const ws = await connectOpen(client);
		client.close();
		await vi.advanceTimersByTimeAsync(5000);
		expect(ws.sent).toEqual([]);
	});
});

describe("logging", () => {
	it("logs debug output only when debug is enabled", async () => {
		await connectOpen(createClient());
		expect(silentLogger.debug).not.toHaveBeenCalled();
		await connectOpen(createClient({ debug: true }));
		expect(silentLogger.debug).toHaveBeenCalled();
	});
});
