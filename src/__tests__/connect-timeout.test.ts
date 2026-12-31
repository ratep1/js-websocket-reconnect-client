// `connectTimeout`: limits one attempt, from calling the URL function until the socket is open.
import WebSocketClient, {
	type UrlProvider,
	WebSocketClientError,
	type WebSocketClientOptions,
	type WebSocketConstructor,
} from "../index.ts";
import { MockWebSocket } from "./helpers/MockWebSocket.ts";

const create = (options: WebSocketClientOptions = {}, url: string | UrlProvider = "ws://x") =>
	new WebSocketClient(url, undefined, {
		WebSocketImpl: MockWebSocket as unknown as WebSocketConstructor,
		logger: {},
		backoffJitter: 0,
		connectTimeout: 100,
		...options,
	});

function record(client: WebSocketClient) {
	const events: string[] = [];
	client.on("statechange", ({ next }) => events.push(next.kind));
	client.on("open", () => events.push("open event"));
	client.on("close", ({ code, reason }) => events.push(`close ${code} ${reason}`));
	client.on("reconnecting", ({ attempt }) => events.push(`reconnecting ${attempt}`));
	return events;
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const never = () => new Promise<string>(() => {});
const slowly = (ms: number) => () => new Promise<string>((resolve) => setTimeout(resolve, ms, "ws://slow"));
const timedOut = ["waiting", "close 1006 Connect timeout", "reconnecting 1"];

beforeEach(() => {
	vi.useFakeTimers();
	MockWebSocket.reset();
});
afterEach(() => {
	expect(vi.getTimerCount(), "timers left over").toBe(0);
	vi.useRealTimers();
});

describe("connectTimeout", () => {
	it("is off by default", async () => {
		const client = create({ connectTimeout: 0 });
		expect(new WebSocketClient("ws://x").options.connectTimeout).toBe(0);
		client.connect();
		expect(vi.getTimerCount()).toBe(0);
		await wait(1e9);
		expect(client.state).toEqual({ kind: "connecting", attempt: 0 });
		client.close();
		MockWebSocket.last.simulateClose();
	});

	it("fails the attempt and retries after the backoff", async () => {
		const warn = vi.fn();
		const client = create({ logger: { warn } });
		const events = record(client);
		const failure = client.connect().catch((error) => error);
		client.send("kept");
		await wait(99);
		expect(events).toEqual(["connecting"]);
		await wait(1);
		expect(events).toEqual(["connecting", ...timedOut]);
		const error = await failure;
		expect(error).toBeInstanceOf(WebSocketClientError);
		expect(error).toMatchObject({ code: "CONNECT_FAILED", message: "Connect timeout: not open after 100 ms" });
		expect("cause" in error).toBe(false);
		expect(warn).toHaveBeenCalledExactlyOnceWith("[WebSocketClient]", "Connect timeout: not open after 100 ms");

		// The slow socket is closed, and whatever it still does is ignored.
		const slow = MockWebSocket.last;
		expect(slow.closeCalls).toHaveLength(1);
		slow.simulateOpen();
		slow.simulateClose();
		expect(client.state.kind).toBe("waiting");

		await wait(1000);
		expect(MockWebSocket.instances).toHaveLength(2);
		MockWebSocket.last.simulateOpen();
		expect(MockWebSocket.last.sent).toEqual(["kept"]);
		client.close();
	});

	it("limits every attempt anew, and uses up the attempts", async () => {
		const client = create({ backoffBase: 10, reconnectRetryMaxNumber: 2 });
		const failed = vi.fn();
		client.on("reconnectfailed", failed);
		client.connect();
		await wait(100 + 10 + 100 + 20 + 99);
		expect(client.state).toEqual({ kind: "connecting", attempt: 2 });
		await wait(1);
		expect(MockWebSocket.instances).toHaveLength(3);
		expect(failed).toHaveBeenCalledExactlyOnceWith({ attempts: 2 });
		expect(client.state).toMatchObject({ kind: "closed", reason: "exhausted" });
	});

	it("asks reconnectPolicy", async () => {
		const reconnectPolicy = vi.fn(() => false);
		const client = create({ reconnectPolicy });
		client.connect();
		await wait(100);
		const event = expect.objectContaining({ code: 1006, reason: "Connect timeout", wasClean: false });
		expect(reconnectPolicy).toHaveBeenCalledExactlyOnceWith(event, 1);
		expect(client.state).toMatchObject({ kind: "closed", reason: "policy" });
	});

	it.each([
		["a string", "ws://x"],
		["a pending function", never],
	])("%s: connect() inside reconnectPolicy starts a new attempt with its own limit", async (_, url) => {
		let calls = 0;
		const client = create(
			{
				reconnectPolicy: () => {
					if (++calls === 1) client.connect();
					return true;
				},
			},
			url,
		);
		const events = record(client);
		client.connect();
		await wait(199);
		expect(events).toEqual(["connecting", "connecting", "close 1006 Connect timeout"]);
		await wait(1);
		expect(events.slice(3)).toEqual(timedOut);
		client.close();
	});

	it("ends once the connection is open", async () => {
		const client = create();
		client.connect();
		await wait(99);
		MockWebSocket.last.simulateOpen();
		expect(vi.getTimerCount()).toBe(0);
		await wait(1000);
		expect(client.isConnected()).toBe(true);
		client.close();
	});

	it("ends when the attempt fails by itself", async () => {
		const client = create({ backoffBase: 1000 });
		const events = record(client);
		client.connect();
		await wait(50);
		MockWebSocket.last.simulateClose(1006, "refused");
		await wait(500);
		expect(events).toEqual(["connecting", "waiting", "close 1006 refused", "reconnecting 1"]);
		client.close();
	});

	it("ends with close(), which still reports the real close event", async () => {
		const client = create();
		const events = record(client);
		client.connect();
		client.close();
		expect(vi.getTimerCount()).toBe(0);
		await wait(1000);
		MockWebSocket.last.simulateClose(1000, "bye");
		expect(events).toEqual(["connecting", "closing", "closed", "close 1000 bye"]);
	});

	it.each([
		["a string", "ws://x"],
		["a pending function", never],
	])("%s: starts over with restart()", async (_, url) => {
		const client = create({}, url);
		const events = record(client);
		client.connect();
		await wait(60);
		client.restart();
		expect(vi.getTimerCount()).toBe(1);
		await wait(99);
		expect(events).toEqual(["connecting", "connecting", "close 1000 Client restart"]);
		await wait(1);
		expect(events.slice(3)).toEqual(timedOut);
		client.close();
	});

	it("uses the given clock", () => {
		const handle = { custom: true };
		const clock = {
			now: () => 0,
			setTimeout: vi.fn(() => handle),
			clearTimeout: vi.fn(),
			setInterval: vi.fn(),
			clearInterval: vi.fn(),
		};
		const client = create({ clock });
		client.connect();
		expect(clock.setTimeout).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 100);
		MockWebSocket.last.simulateOpen();
		expect(clock.clearTimeout).toHaveBeenCalledExactlyOnceWith(handle);
		client.close();

		// Without a limit there is no timer to set, and none to clear.
		clock.setTimeout.mockClear();
		clock.clearTimeout.mockClear();
		const unlimited = create({ clock, connectTimeout: 0 });
		unlimited.connect();
		MockWebSocket.last.simulateOpen();
		expect(clock.setTimeout).not.toHaveBeenCalled();
		expect(clock.clearTimeout).not.toHaveBeenCalled();
		unlimited.close();
	});

	it("ignores a timer that fires although it was cleared", () => {
		const callbacks: Array<() => void> = [];
		const clock = {
			now: () => 0,
			setTimeout: (callback: () => void) => callbacks.push(callback),
			clearTimeout: () => {},
			setInterval: () => 0,
			clearInterval: () => {},
		};
		const client = create({ clock });
		const events = record(client);
		client.connect();
		client.restart();
		callbacks[0]?.();
		expect(client.state.kind).toBe("connecting");
		MockWebSocket.last.simulateOpen();
		callbacks[1]?.();
		expect(events).toEqual(["connecting", "connecting", "close 1000 Client restart", "open", "open event"]);
		client.close();
	});
});

describe("connectTimeout with a URL function", () => {
	it("limits the function too, and ignores a late result", async () => {
		const client = create({}, slowly(150));
		const events = record(client);
		const failure = client.connect().catch((error) => error);
		await wait(100);
		expect(events).toEqual(["connecting", ...timedOut]);
		expect(await failure).toMatchObject({ code: "CONNECT_FAILED", message: "Connect timeout: not open after 100 ms" });
		await wait(100);
		expect(MockWebSocket.instances).toHaveLength(0);
		expect(client.url).toBe("");
		client.close();
	});

	it("ignores a late failure", async () => {
		const warn = vi.fn();
		const client = create({ logger: { warn } }, () => slowly(150)().then(() => Promise.reject(new Error("late"))));
		const events = record(client);
		client.connect();
		await wait(200);
		expect(events).toEqual(["connecting", ...timedOut]);
		expect(warn).toHaveBeenCalledTimes(1);
		client.close();
	});

	it("is one limit for the function and the socket together", async () => {
		const client = create({}, slowly(60));
		const events = record(client);
		client.connect();
		await wait(99);
		expect(MockWebSocket.instances).toHaveLength(1);
		expect(events).toEqual(["connecting"]);
		await wait(1);
		expect(events).toEqual(["connecting", ...timedOut]);
		expect(MockWebSocket.last.closeCalls).toHaveLength(1);
		client.close();
	});

	it.each([
		["close()", never, (client: WebSocketClient) => client.close()],
		["a result that is not a URL", () => 5 as unknown as string, () => {}],
	])("ends with %s", async (_, url, act) => {
		const client = create({}, url);
		client.connect();
		act(client);
		await wait(0);
		expect(client.state.kind).toBe("closed");
		expect(vi.getTimerCount()).toBe(0);
	});
});
