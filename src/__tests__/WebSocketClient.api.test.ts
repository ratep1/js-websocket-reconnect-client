import CjsDefault from "../default.ts";
import WebSocketClient, {
	type ConnectionState,
	constantBackoff,
	jsonCodec,
	WebSocketClient as NamedClient,
	WebSocketClientError,
	type WebSocketClientOptions,
	type WebSocketConstructor,
} from "../index.ts";
import { MockWebSocket } from "./helpers/MockWebSocket.ts";

const URL = "ws://localhost:1234";
const silentLogger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function createClient<In = unknown, Out = unknown>(options: WebSocketClientOptions<In, Out> = {}) {
	return new WebSocketClient<In, Out>(URL, undefined, {
		WebSocketImpl: MockWebSocket as unknown as WebSocketConstructor,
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

describe("exports", () => {
	it("exposes the class as default and named export, helpers as statics for CJS/UMD", () => {
		expect(NamedClient).toBe(WebSocketClient);
		expect(CjsDefault).toBe(WebSocketClient);
		expect(WebSocketClient.jsonCodec).toBe(jsonCodec);
		expect(WebSocketClient.WebSocketClientError).toBe(WebSocketClientError);
		expect(typeof WebSocketClient.exponentialBackoff).toBe("function");
	});
});

describe("WebSocketClientError", () => {
	it("carries `cause` like a native error: only when given, and not enumerable", () => {
		const cause = new TypeError("inner");
		const error = new WebSocketClientError("SERIALIZE", "outer", { cause });
		expect(error.cause).toBe(cause);
		expect(Object.keys(error)).not.toContain("cause");
		expect("cause" in new WebSocketClientError("TIMEOUT", "x")).toBe(false);
	});
});

describe("0.0.15 compatibility", () => {
	// Removing a member released in 0.0.15 is a breaking change: list it in the CHANGELOG, then here.
	const released = [
		...["url", "protocols", "options", "webSocket", "retryNumber"],
		...["onOpen", "onMessage", "onClose", "onError"],
		...["addOnOpenHandler", "addOnMessageHandler", "addOnCloseHandler", "addOnErrorHandler"],
		...["getCurrentState", "getBinaryType", "getBufferedAmount", "getExtensions", "getProtocol", "getUrl"],
		...["connect", "send", "restart", "close"],
	];
	const removed = ["shouldClose", "shouldRestart", "reconnect"];

	it("keeps every released public member except the documented removals", () => {
		const client = new WebSocketClient(URL, "chat");
		expect(released.filter((name) => !(name in client))).toEqual([]);
		expect(removed.filter((name) => name in client)).toEqual([]);
	});
});

describe("state machine", () => {
	it("walks idle → connecting → open → waiting → connecting → open → closing → closed", async () => {
		const client = createClient({ backoffBase: 100 });
		const kinds: string[] = [client.state.kind];
		client.on("statechange", ({ next }) => kinds.push(next.kind));

		const ws = await connectOpen(client);
		ws.simulateFailure();
		expect(client.state).toMatchObject({ kind: "waiting", attempt: 1, delay: 100 });
		await vi.advanceTimersByTimeAsync(100);
		MockWebSocket.last.simulateOpen();
		client.close();
		MockWebSocket.last.simulateClose(1000);

		expect(kinds).toEqual(["idle", "connecting", "open", "waiting", "connecting", "open", "closing", "closed"]);
		expect(client.state).toEqual({ kind: "closed", reason: "client" });
	});

	it("reports why it stopped", async () => {
		const exhausted = createClient({ backoff: constantBackoff(10, { maxAttempts: 1 }) });
		void exhausted.connect();
		MockWebSocket.last.simulateFailure();
		await vi.advanceTimersByTimeAsync(10);
		MockWebSocket.last.simulateFailure();
		expect(exhausted.state).toMatchObject({
			kind: "closed",
			reason: "exhausted",
			error: { code: "RECONNECT_EXHAUSTED" },
		});

		const rejected = createClient({ shouldReconnect: false });
		await connectOpen(rejected);
		MockWebSocket.last.simulateClose();
		expect(rejected.state).toMatchObject({ kind: "closed", reason: "policy", error: { code: "RECONNECT_REJECTED" } });

		const fatal = new WebSocketClient(URL, undefined, { logger: silentLogger });
		vi.stubGlobal("WebSocket", undefined);
		await fatal.connect().catch(() => {});
		vi.unstubAllGlobals();
		expect(fatal.state).toMatchObject({ kind: "closed", reason: "fatal", error: { code: "NO_IMPLEMENTATION" } });
	});

	it("returns a fresh snapshot that does not expose internals", async () => {
		const client = createClient();
		await connectOpen(client);
		const state: ConnectionState = client.state;
		expect(state).toEqual({ kind: "open" });
		expect(Object.isFrozen(state) || !("connection" in state)).toBe(true);
	});
});

describe("events", () => {
	it("supports multiple typed listeners and unsubscribe", async () => {
		const client = createClient<{ type: string }>();
		const a = vi.fn();
		const b = vi.fn();
		const offA = client.on("message", ({ data }) => a(data.type));
		client.on("message", b);
		const ws = await connectOpen(client);
		ws.simulateMessage('{"type":"hello"}');
		offA();
		ws.simulateMessage('{"type":"again"}');
		expect(a).toHaveBeenCalledExactlyOnceWith("hello");
		expect(b).toHaveBeenCalledTimes(2);
	});

	it("once() and off() work", async () => {
		const client = createClient();
		const onceListener = vi.fn();
		const offListener = vi.fn();
		client.once("open", onceListener);
		client.on("open", offListener);
		client.off("open", offListener);
		await connectOpen(client);
		client.restart();
		MockWebSocket.last.simulateOpen();
		expect(onceListener).toHaveBeenCalledTimes(1);
		expect(offListener).not.toHaveBeenCalled();
	});

	it("emits reconnecting with attempt and delay, after close", async () => {
		const client = createClient({ backoffBase: 100 });
		const order: string[] = [];
		client.on("close", () => order.push("close"));
		client.on("reconnecting", ({ attempt, delay }) => order.push(`reconnecting ${attempt} ${delay}`));
		const ws = await connectOpen(client);
		ws.simulateFailure();
		expect(order).toEqual(["close", "reconnecting 1 100"]);
	});

	it("does not announce a reconnect a close listener already replaced", async () => {
		const client = createClient({ backoffBase: 100 });
		const reconnecting = vi.fn();
		client.on("reconnecting", reconnecting);
		client.on("close", () => client.close());
		const ws = await connectOpen(client);
		ws.simulateFailure();
		expect(reconnecting).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(10_000);
		expect(MockWebSocket.instances).toHaveLength(1);
	});

	it("keeps working when a listener throws", async () => {
		const client = createClient();
		client.on("open", () => {
			throw new Error("listener bug");
		});
		client.send("queued");
		const ws = await connectOpen(client);
		expect(ws.sent).toEqual(["queued"]);
		expect(client.isConnected()).toBe(true);
		expect(silentLogger.error).toHaveBeenCalledWith(
			expect.stringContaining('"open" listener threw'),
			expect.any(Error),
		);
	});

	it("legacy onX properties and add*Handler map onto the emitter (one slot each)", async () => {
		const client = createClient();
		const first = vi.fn();
		const second = vi.fn();
		client.onMessage = first;
		client.addOnMessageHandler(second);
		const ws = await connectOpen(client);
		ws.simulateMessage('{"a":1}');
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledWith({ a: 1 }, expect.anything());
		client.onMessage = undefined;
		ws.simulateMessage("x");
		expect(second).toHaveBeenCalledTimes(1);
	});
});

describe("strategies", () => {
	it("uses a custom backoff strategy", async () => {
		const delay = vi.fn((attempt: number) => (attempt > 2 ? null : attempt * 1000));
		const onFailed = vi.fn();
		const client = createClient({ backoff: { delay } });
		client.on("reconnectfailed", onFailed);
		void client.connect();
		MockWebSocket.last.simulateFailure();
		await vi.advanceTimersByTimeAsync(1000);
		MockWebSocket.last.simulateFailure();
		await vi.advanceTimersByTimeAsync(2000);
		MockWebSocket.last.simulateFailure();
		expect(delay.mock.calls.map(([attempt]) => attempt)).toEqual([1, 2, 3]);
		expect(onFailed).toHaveBeenCalledWith({ attempts: 2 });
		expect(MockWebSocket.instances).toHaveLength(3);
	});

	it("passes the close event and next attempt to reconnectPolicy", async () => {
		const reconnectPolicy = vi.fn((event: CloseEvent) => event.code !== 4001);
		const client = createClient({ reconnectPolicy, backoffBase: 10 });
		const ws = await connectOpen(client);
		ws.simulateClose(1006);
		expect(reconnectPolicy).toHaveBeenCalledWith(expect.objectContaining({ code: 1006 }), 1);
		await vi.advanceTimersByTimeAsync(10);
		MockWebSocket.last.simulateClose(4001);
		expect(client.state).toMatchObject({ kind: "closed", reason: "policy" });
	});

	it("uses a custom codec for both directions", async () => {
		const codec = {
			encode: (data: { n: number }) => `n=${data.n}`,
			decode: (raw: unknown) => ({ text: String(raw).toUpperCase() }),
		};
		const client = createClient<{ text: string }, { n: number }>({ codec });
		const received = vi.fn();
		client.on("message", ({ data }) => received(data.text));
		const ws = await connectOpen(client);
		client.send({ n: 7 });
		ws.simulateMessage("hi");
		expect(ws.sent).toEqual(["n=7"]);
		expect(received).toHaveBeenCalledWith("HI");
	});

	it("drops messages the codec cannot decode", async () => {
		const client = createClient({
			codec: {
				encode: String,
				decode: () => {
					throw new Error("bad frame");
				},
			},
		});
		const received = vi.fn();
		client.on("message", received);
		const ws = await connectOpen(client);
		ws.simulateMessage("x");
		expect(received).not.toHaveBeenCalled();
		expect(silentLogger.error).toHaveBeenCalledWith(expect.stringContaining("decode"), expect.any(Error));
	});

	it("uses an injected clock", async () => {
		let scheduled: (() => void) | undefined;
		const clock = {
			now: () => 0,
			setTimeout: (fn: () => void) => {
				scheduled = fn;
				return 1;
			},
			clearTimeout: vi.fn(),
			setInterval: vi.fn(),
			clearInterval: vi.fn(),
		};
		const client = createClient({ clock });
		const ws = await connectOpen(client);
		ws.simulateFailure();
		expect(MockWebSocket.instances).toHaveLength(1);
		scheduled?.();
		expect(MockWebSocket.instances).toHaveLength(2);
	});
});

describe("typed errors", () => {
	it("rejects with WebSocketClientError codes", async () => {
		const client = createClient({ maxQueueSize: 1 });
		const queued = client.sendAsync("a", 0);
		await expect(client.sendAsync("b")).rejects.toMatchObject({ name: "WebSocketClientError", code: "QUEUE_FULL" });
		const connecting = client.connect();
		client.close();
		await expect(connecting).rejects.toBeInstanceOf(WebSocketClientError);
		await expect(connecting).rejects.toMatchObject({ code: "CLOSED_BY_CLIENT" });
		await expect(queued).rejects.toMatchObject({ code: "CLOSED_BY_CLIENT" });
	});

	it("CONNECT_FAILED when an attempt closes before opening", async () => {
		const client = createClient();
		const promise = client.connect();
		MockWebSocket.last.simulateFailure();
		await expect(promise).rejects.toMatchObject({ code: "CONNECT_FAILED" });
	});
});

describe("AbortSignal", () => {
	it("connect({ signal }) stops waiting without cancelling the connection", async () => {
		const client = createClient();
		const controller = new AbortController();
		const promise = client.connect({ signal: controller.signal });
		controller.abort();
		await expect(promise).rejects.toMatchObject({ code: "ABORTED" });
		MockWebSocket.last.simulateOpen();
		expect(client.isConnected()).toBe(true);
	});

	it("connect() with an already aborted signal rejects immediately", async () => {
		const client = createClient();
		await expect(client.connect({ signal: AbortSignal.abort() })).rejects.toMatchObject({ code: "ABORTED" });
	});

	it("sendAsync({ signal }) removes the message from the queue", async () => {
		const client = createClient();
		const controller = new AbortController();
		const promise = client.sendAsync("x", { signal: controller.signal, timeout: 0 });
		expect(client.getQueueSize()).toBe(1);
		controller.abort();
		await expect(promise).rejects.toMatchObject({ code: "ABORTED" });
		expect(client.getQueueSize()).toBe(0);
	});
});

describe("close() signatures", () => {
	it("close(code, reason) and legacy close(false, code, reason) behave the same", async () => {
		const a = createClient();
		const wsA = await connectOpen(a);
		a.close(4000, "bye");
		const b = createClient();
		const wsB = await connectOpen(b);
		b.close(false, 4000, "bye");
		expect(wsA.closeCalls).toEqual([{ code: 4000, reason: "bye" }]);
		expect(wsB.closeCalls).toEqual([{ code: 4000, reason: "bye" }]);
	});

	it("close() while waiting goes straight to closed", async () => {
		const client = createClient({ backoffBase: 100 });
		const ws = await connectOpen(client);
		ws.simulateFailure();
		client.close();
		expect(client.state).toEqual({ kind: "closed", reason: "client" });
	});
});

// The state diagram in README.md.
describe("state transitions", () => {
	function record(options: WebSocketClientOptions) {
		const client = createClient(options);
		const steps: string[] = [];
		client.on("statechange", ({ prev, next }) => steps.push(`${prev.kind} > ${next.kind}`));
		return { client, steps };
	}

	it("gives up from connecting, not from waiting", async () => {
		const { client, steps } = record({ backoffBase: 100, reconnectRetryMaxNumber: 1 });
		(await connectOpen(client)).simulateFailure();
		vi.advanceTimersByTime(100);
		MockWebSocket.last.simulateFailure();
		expect(steps).toEqual([
			"idle > connecting",
			"connecting > open",
			"open > waiting",
			"waiting > connecting",
			"connecting > closed",
		]);
		expect(client.state).toMatchObject({ kind: "closed", reason: "exhausted" });
	});

	it("gives up from open when the policy says no", async () => {
		const { client, steps } = record({ reconnectPolicy: () => false });
		(await connectOpen(client)).simulateFailure();
		expect(steps.at(-1)).toBe("open > closed");
	});

	it("goes straight to closed when the socket cannot be created", () => {
		const { client, steps } = record({
			WebSocketImpl: class {
				constructor() {
					throw new SyntaxError("bad url");
				}
			} as unknown as WebSocketConstructor,
		});
		client.connect().catch(() => {});
		expect(steps).toEqual(["idle > closed"]);
		expect(client.state).toMatchObject({ kind: "closed", reason: "fatal" });
	});

	it("restart() and connect() go to connecting from any other state", async () => {
		const { client, steps } = record({ backoffBase: 100 });
		await connectOpen(client);
		client.restart();
		expect(steps.at(-1)).toBe("open > connecting");
		MockWebSocket.last.simulateFailure();
		client.connect().catch(() => {});
		expect(steps.at(-1)).toBe("waiting > connecting");
		client.close();
		client.connect().catch(() => {});
		expect(steps.at(-1)).toBe("closing > connecting");
	});

	it("close() passes through closing only when there is a socket", async () => {
		const waiting = record({ backoffBase: 100 });
		(await connectOpen(waiting.client)).simulateFailure();
		waiting.client.close();
		expect(waiting.steps.at(-1)).toBe("waiting > closed");

		const open = record({});
		await connectOpen(open.client);
		open.client.close();
		expect(open.steps.at(-1)).toBe("open > closing");
	});
});
