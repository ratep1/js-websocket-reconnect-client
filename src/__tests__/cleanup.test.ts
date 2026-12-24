// Behaviour that is easy to break without noticing: released timers and listeners, error causes,
// and less common paths. Most of these were found by mutation testing (`yarn test:mutation`).
import WebSocketClient, {
	constantBackoff,
	jsonCodec,
	type WebSocketClientOptions,
	type WebSocketConstructor,
} from "../index.ts";
import { MockWebSocket } from "./helpers/MockWebSocket.ts";

const create = (options: WebSocketClientOptions = {}) =>
	new WebSocketClient("ws://x", undefined, {
		WebSocketImpl: MockWebSocket as unknown as WebSocketConstructor,
		logger: {},
		backoffJitter: 0,
		...options,
	});

function open(client: WebSocketClient) {
	client.connect().catch(() => {});
	MockWebSocket.last.simulateOpen();
	return MockWebSocket.last;
}

/** An AbortSignal that counts its listeners. */
function trackedSignal() {
	const controller = new AbortController();
	const listeners = new Set<unknown>();
	const { signal } = controller;
	const add = signal.addEventListener.bind(signal);
	const remove = signal.removeEventListener.bind(signal);
	signal.addEventListener = (type: string, fn: EventListener, options?: AddEventListenerOptions) => {
		listeners.add(fn);
		add(type, fn, options);
	};
	signal.removeEventListener = (type: string, fn: EventListener) => {
		if (type === "abort") listeners.delete(fn);
		remove(type, fn);
	};
	return { controller, signal, listeners };
}

beforeEach(() => {
	vi.useFakeTimers();
	MockWebSocket.reset();
});
afterEach(() => {
	vi.useRealTimers();
});

describe("timers are released", () => {
	it.each(["close", "restart", "connect"] as const)("%s() during the backoff wait", (method) => {
		const client = create({ backoffBase: 100 });
		open(client).simulateFailure();
		expect(vi.getTimerCount()).toBe(1);
		void client[method]();
		expect(vi.getTimerCount()).toBe(0);
	});

	it.each(["close", "restart"] as const)("heartbeat timers on %s()", (method) => {
		const client = create({ heartbeatInterval: 10, heartbeatTimeout: 50, pingMessage: "ping" });
		open(client);
		expect(vi.getTimerCount()).toBe(2);
		client[method]();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("heartbeat timers when the connection is lost, and only one set after reconnecting", () => {
		const client = create({ heartbeatInterval: 10, heartbeatTimeout: 50, pingMessage: "ping", backoffBase: 100 });
		open(client).simulateFailure();
		expect(vi.getTimerCount()).toBe(1); // the backoff
		vi.advanceTimersByTime(100);
		MockWebSocket.last.simulateOpen();
		expect(vi.getTimerCount()).toBe(2);
	});

	it("the sendAsync() timeout once the message is sent", async () => {
		const client = create();
		const sent = client.sendAsync("x", { timeout: 1000 });
		expect(vi.getTimerCount()).toBe(1);
		open(client);
		await sent;
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe("AbortSignal", () => {
	it("sendAsync() with an aborted signal rejects with the reason and sends nothing", async () => {
		const client = create();
		const socket = open(client);
		const reason = new Error("user left");
		await expect(client.sendAsync("x", { signal: AbortSignal.abort(reason) })).rejects.toMatchObject({
			code: "ABORTED",
			message: "sendAsync() aborted",
			cause: reason,
		});
		expect(socket.sent).toEqual([]);
	});

	it("sendAsync() keeps the reason when aborted in the queue", async () => {
		const client = create();
		const { controller, signal } = trackedSignal();
		const sent = client.sendAsync("x", { signal });
		const reason = new Error("late");
		controller.abort(reason);
		await expect(sent).rejects.toMatchObject({ code: "ABORTED", message: "sendAsync aborted", cause: reason });
	});

	it("sendAsync() removes its listener once the message is sent", async () => {
		const client = create();
		const { signal, listeners } = trackedSignal();
		const sent = client.sendAsync("x", { signal });
		expect(listeners.size).toBe(1);
		open(client);
		await sent;
		expect(listeners.size).toBe(0);
	});

	it("connect() removes its listener once open", async () => {
		const client = create();
		const { signal, listeners } = trackedSignal();
		const opened = client.connect({ signal });
		expect(listeners.size).toBe(1);
		MockWebSocket.last.simulateOpen();
		await opened;
		expect(listeners.size).toBe(0);
	});

	it("connect() keeps the reason, and aborting one caller does not affect another", async () => {
		const client = create();
		const { controller, signal } = trackedSignal();
		const aborted = client.connect({ signal });
		const other = client.connect();
		const reason = new Error("gone");
		controller.abort(reason);
		await expect(aborted).rejects.toMatchObject({ code: "ABORTED", message: "connect() aborted", cause: reason });
		MockWebSocket.last.simulateOpen();
		await expect(other).resolves.toBeUndefined();
		await expect(create().connect({ signal })).rejects.toMatchObject({ message: "connect() aborted", cause: reason });
	});
});

describe("error causes", () => {
	const cause = new Error("inner");

	it("SEND_FAILED: directly and from the queue", async () => {
		const client = create();
		const queued = client.sendAsync("a");
		client.connect().catch(() => {});
		MockWebSocket.last.onSend = () => {
			throw cause;
		};
		MockWebSocket.last.simulateOpen();
		await expect(queued).rejects.toMatchObject({ code: "SEND_FAILED", cause });
		await expect(client.sendAsync("b")).rejects.toMatchObject({ code: "SEND_FAILED", cause });
	});

	it("SERIALIZE and INVALID_SOCKET", async () => {
		const codec = {
			...jsonCodec(),
			encode: () => {
				throw cause;
			},
		};
		await expect(create({ codec }).sendAsync("a")).rejects.toMatchObject({ code: "SERIALIZE", cause });
		const WebSocketImpl = class {
			constructor() {
				throw cause;
			}
		} as unknown as WebSocketConstructor;
		await expect(create({ WebSocketImpl }).connect()).rejects.toMatchObject({ code: "INVALID_SOCKET", cause });
	});
});

describe("close() once stopped", () => {
	it("turns exhausted into client, resolves shutdown() and reports the change once", async () => {
		const client = create({ backoff: constantBackoff(1, { maxAttempts: 1 }) });
		open(client).simulateFailure();
		vi.advanceTimersByTime(1);
		MockWebSocket.last.simulateFailure();
		expect(client.state).toMatchObject({ kind: "closed", reason: "exhausted" });

		const changes = vi.fn();
		client.on("statechange", changes);
		await client.shutdown(0);
		expect(client.state).toEqual({ kind: "closed", reason: "client" });
		client.close();
		expect(changes).toHaveBeenCalledOnce();
	});

	it("shutdown() resolves at once while idle or waiting", async () => {
		const waiting = create({ backoffBase: 100 });
		open(waiting).simulateFailure();
		for (const client of [create(), waiting]) {
			const done = vi.fn();
			void client.shutdown(60_000).then(done);
			await Promise.resolve();
			await Promise.resolve();
			expect(done).toHaveBeenCalledOnce();
		}
	});
});

describe("listeners that act before the retry events", () => {
	it("no `reconnecting` after a close listener called connect()", () => {
		const client = create({ backoffBase: 100 });
		const reconnecting = vi.fn();
		client.on("reconnecting", reconnecting);
		client.once("close", () => void client.connect());
		open(client).simulateFailure();
		expect(client.state.kind).toBe("connecting");
		expect(reconnecting).not.toHaveBeenCalled();
	});

	it("`waiting` tells when the retry is due", () => {
		const client = create({ backoffBase: 100 });
		open(client).simulateFailure();
		expect(client.state).toEqual({ kind: "waiting", attempt: 1, delay: 100, until: Date.now() + 100 });
	});
});

describe("events caused by listeners", () => {
	it("reach every listener in the order they happened", () => {
		const client = create({ backoffBase: 100 });
		const events: string[] = [];
		client.on("statechange", ({ next }) => {
			if (next.kind === "waiting") client.close();
		});
		client.on("statechange", ({ prev, next }) => events.push(`${prev.kind} > ${next.kind}`));
		client.on("close", () => events.push("close"));
		open(client).simulateFailure();
		expect(events.slice(2)).toEqual(["open > waiting", "waiting > closed", "close"]);
		expect(client.state.kind).toBe("closed");
	});

	it("wait for the other listeners, across event types", () => {
		const client = create();
		const events: string[] = [];
		open(client);
		client.on("close", () => void client.connect());
		client.on("statechange", ({ next }) => events.push(next.kind));
		client.on("close", () => events.push("close"));
		MockWebSocket.last.simulateFailure();
		expect(events).toEqual(["waiting", "close", "connecting"]);
	});

	it("are still delivered after a listener threw and the logger threw too", () => {
		const client = create({
			logger: {
				error: () => {
					throw new Error("logger");
				},
			},
		});
		client.once("statechange", () => {
			throw new Error("listener");
		});
		expect(() => client.restart()).toThrow("logger");
		const listener = vi.fn();
		client.on("statechange", listener);
		client.close();
		expect(listener).toHaveBeenCalled();
	});
});

describe("debug", () => {
	it("logs each state change once, and nothing when off", () => {
		const debug = vi.fn();
		open(create({ debug: true, logger: { debug } }));
		expect(debug.mock.calls).toEqual([
			["[WebSocketClient ws://x] idle → connecting"],
			["[WebSocketClient ws://x] connecting → open"],
		]);
		debug.mockClear();
		open(create({ logger: { debug } }));
		expect(debug).not.toHaveBeenCalled();
	});
});

describe("once()", () => {
	it("registers the same listener once, can be cancelled, and can be added again after firing", () => {
		const client = create({ backoffBase: 100 });
		const listener = vi.fn();
		client.once("open", listener);
		client.once("open", listener);
		open(client);
		expect(listener).toHaveBeenCalledOnce();

		client.once("open", listener);
		client.restart();
		MockWebSocket.last.simulateOpen();
		expect(listener).toHaveBeenCalledTimes(2);

		client.once("open", listener);
		client.once("open", listener)();
		client.restart();
		MockWebSocket.last.simulateOpen();
		expect(listener).toHaveBeenCalledTimes(2);
	});
});

describe("a logger without methods", () => {
	it("is accepted everywhere something is logged", () => {
		const client = create({ maxQueueSize: 1, debug: true, backoff: constantBackoff(1, { maxAttempts: 1 }) });
		client.on("open", () => {
			throw new Error("listener");
		});
		expect(client.send(() => {})).toBe(false); // not serializable
		client.send("a");
		expect(client.send("b")).toBe(false); // queue full
		const socket = open(client);
		socket.onSend = () => {
			throw new Error("send");
		};
		expect(client.send("c")).toBe(false);
		socket.simulateFailure();
		vi.advanceTimersByTime(1);
		MockWebSocket.last.simulateFailure(); // gives up
		expect(client.send("d")).toBe(false);
		expect(client.state).toMatchObject({ reason: "exhausted" });
	});
});

describe("deprecated handler properties", () => {
	it("return the handler that was set", () => {
		const client = create();
		const handlers = { onOpen: vi.fn(), onMessage: vi.fn(), onClose: vi.fn(), onError: vi.fn() };
		Object.assign(client, handlers);
		const { onOpen, onMessage, onClose, onError } = client;
		expect({ onOpen, onMessage, onClose, onError }).toEqual(handlers);
		client.addOnMessageHandler();
		client.addOnCloseHandler();
		client.addOnErrorHandler();
		expect([client.onMessage, client.onClose, client.onError]).toEqual([onMessage, onClose, onError]);
	});
});

describe("options left out", () => {
	it("do not touch `protocols` or the socket's binaryType", () => {
		const client = create();
		expect("protocols" in client).toBe(false);
		expect(open(client).binaryType).toBe("blob");
	});
});

describe("binary payloads", () => {
	const codec = jsonCodec();
	const transferred = () => {
		const buffer = new ArrayBuffer(4);
		structuredClone(buffer, { transfer: [buffer] });
		return buffer;
	};

	it("rejects shared and transferred memory, with the reason", () => {
		expect(() => codec.encode(new SharedArrayBuffer(1))).toThrow("SharedArrayBuffer-backed");
		expect(() => codec.encode(new Uint8Array(new SharedArrayBuffer(1)))).toThrow("SharedArrayBuffer-backed");
		expect(() => codec.encode(transferred())).toThrow("detached");
		expect(() => codec.encode(() => {})).toThrow("Cannot serialize value of type function");
	});

	it("recognises transferred buffers without `ArrayBuffer.prototype.detached` (Node.js 20, older browsers)", () => {
		const original = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "detached");
		Object.defineProperty(ArrayBuffer.prototype, "detached", { value: undefined, configurable: true });
		try {
			expect(() => codec.encode(transferred())).toThrow("detached");
			const buffer = new ArrayBuffer(4);
			expect(codec.encode(buffer)).toBe(buffer);
		} finally {
			if (original) Object.defineProperty(ArrayBuffer.prototype, "detached", original);
			else Reflect.deleteProperty(ArrayBuffer.prototype, "detached");
		}
	});

	it("works without the SharedArrayBuffer and Blob globals", () => {
		vi.stubGlobal("SharedArrayBuffer", undefined);
		vi.stubGlobal("Blob", undefined);
		try {
			const bytes = new Uint8Array(1);
			expect(codec.encode(bytes)).toBe(bytes);
			expect(codec.encode({ a: 1 })).toBe('{"a":1}');
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe("a replaced socket", () => {
	it("that throws on close() does not stop the new connection", () => {
		const client = create();
		const old = open(client);
		old.close = () => {
			throw new Error("close");
		};
		client.restart();
		expect(MockWebSocket.last).not.toBe(old);
		MockWebSocket.last.simulateOpen();
		expect(client.isConnected()).toBe(true);
	});
});
