// The URL as a function: called for every attempt, synchronous or not, and allowed to fail.
import WebSocketClient, {
	type ConnectionState,
	type UrlProvider,
	WebSocketClientError,
	type WebSocketClientOptions,
	type WebSocketConstructor,
} from "../index.ts";
import { MockWebSocket } from "./helpers/MockWebSocket.ts";

const create = (url: string | UrlProvider, options: WebSocketClientOptions = {}) =>
	new WebSocketClient(url, undefined, {
		WebSocketImpl: MockWebSocket as unknown as WebSocketConstructor,
		logger: {},
		backoffJitter: 0,
		...options,
	});

/** Everything listeners see, in order. */
function record(client: WebSocketClient) {
	const events: string[] = [];
	client.on("statechange", ({ next }) => events.push(next.kind));
	client.on("open", () => events.push("open event"));
	client.on("close", ({ code, reason }) => events.push(`close ${code} ${reason}`));
	client.on("reconnecting", ({ attempt }) => events.push(`reconnecting ${attempt}`));
	return events;
}

/** A URL function whose promises the test settles by hand. */
function manual() {
	const calls: Array<{ resolve: (url: string) => void; reject: (error: unknown) => void }> = [];
	const url = () => new Promise<string>((resolve, reject) => calls.push({ resolve, reject }));
	const settle = async (index: number, how: "resolve" | "reject", value: unknown) => {
		(calls[index] as (typeof calls)[number])[how](value as string);
		await vi.advanceTimersByTimeAsync(0);
	};
	return { url, calls, settle };
}

/** The function is called, and its result used, once the current operation is done. */
const flush = () => vi.advanceTimersByTimeAsync(0);
const urls = () => MockWebSocket.instances.map((ws) => ws.url);

beforeEach(() => {
	vi.useFakeTimers();
	MockWebSocket.reset();
});
afterEach(() => {
	expect(vi.getTimerCount(), "timers left over").toBe(0);
	vi.useRealTimers();
});

describe("URL from a function", () => {
	it("is asked again for every attempt, not before", async () => {
		let token = 0;
		const url = vi.fn(() => `ws://x/?token=${++token}`);
		const client = create(url);
		expect(url).not.toHaveBeenCalled();
		expect(client.url).toBe("");

		const connected = client.connect();
		await flush();
		expect(urls()).toEqual(["ws://x/?token=1"]);
		MockWebSocket.last.simulateOpen();
		await connected;
		MockWebSocket.last.simulateClose();
		expect(url).toHaveBeenCalledTimes(1); // not while waiting for the backoff
		await vi.advanceTimersByTimeAsync(1000);
		expect(urls()).toEqual(["ws://x/?token=1", "ws://x/?token=2"]);
		expect(client.url).toBe("ws://x/?token=2");
		client.restart();
		await flush();
		expect(MockWebSocket.last.url).toBe("ws://x/?token=3");
		client.close();
	});

	it("reports the same events as a string", async () => {
		const events = await Promise.all(
			["ws://x", () => "ws://x", async () => "ws://x"].map(async (url) => {
				const client = create(url);
				const seen = record(client);
				client.connect();
				await vi.advanceTimersByTimeAsync(0);
				return { client, seen, socket: MockWebSocket.instances.at(-1) as MockWebSocket };
			}),
		);
		// The clients were created side by side; drive each through its own socket.
		for (const { client } of events) (client.webSocket as unknown as MockWebSocket).simulateOpen();
		for (const { client } of events) (client.webSocket as unknown as MockWebSocket).simulateClose(1006, "lost");
		for (const { client, seen } of events) {
			expect(seen).toEqual(["connecting", "open", "open event", "waiting", "close 1006 lost", "reconnecting 1"]);
			client.close();
		}
	});

	it("is `connecting` while the promise is pending", async () => {
		const { url, settle } = manual();
		const client = create(url);
		const states: ConnectionState[] = [];
		client.on("statechange", ({ next }) => states.push(next));
		const connected = client.connect();
		expect(client.state).toEqual({ kind: "connecting", attempt: 0 });
		expect(client.isConnecting()).toBe(true);
		expect(client.webSocket).toBeUndefined();
		expect(client.send("early")).toBe(true);

		await flush();
		await settle(0, "resolve", "ws://x/1");
		expect(states).toEqual([{ kind: "connecting", attempt: 0 }]);
		MockWebSocket.last.simulateOpen();
		await connected;
		expect(MockWebSocket.last.sent).toEqual(["early"]);
		client.close();
	});

	it("keeps the attempt number while the promise is pending", async () => {
		const { url, settle } = manual();
		const client = create(url);
		client.connect().catch(() => {});
		await flush();
		await settle(0, "resolve", "ws://x");
		MockWebSocket.last.simulateClose();
		await vi.advanceTimersByTimeAsync(1000);
		expect(client.retryNumber).toBe(1);
		await flush();
		await settle(1, "resolve", "ws://x");
		expect(client.state).toEqual({ kind: "connecting", attempt: 1 });
		client.close();
	});

	it("asks once when connect() is called several times, also from the function itself", async () => {
		const joined: Array<Promise<void>> = [];
		const url = vi.fn(async () => {
			joined.push(client.connect());
			return "ws://x";
		});
		const client = create(url);
		joined.push(client.connect(), client.connect());
		await vi.advanceTimersByTimeAsync(0);
		expect(url).toHaveBeenCalledTimes(1);
		MockWebSocket.last.simulateOpen();
		await Promise.all(joined);
		expect(joined).toHaveLength(3);
		client.close();
	});

	it("accepts any thenable", async () => {
		// biome-ignore lint/suspicious/noThenProperty: that is the point
		const client = create(() => ({ then: (done: (url: string) => void) => done("ws://then") }) as PromiseLike<string>);
		client.connect();
		await vi.advanceTimersByTimeAsync(0);
		expect(urls()).toEqual(["ws://then"]);
		client.close();
	});
});

describe("a URL function that fails", () => {
	const error = new Error("401");

	it.each([
		[
			"throws",
			() => {
				throw error;
			},
		],
		["rejects", () => Promise.reject(error)],
	])("%s: counts as a failed attempt and is retried", async (_, fail) => {
		const warn = vi.fn();
		const url = vi.fn<UrlProvider>().mockImplementationOnce(fail).mockReturnValue("ws://x");
		const client = create(url, { logger: { warn } });
		const events = record(client);
		const failure = client.connect().catch((reason) => reason);
		await vi.advanceTimersByTimeAsync(0);
		const reason = await failure;
		expect(reason).toBeInstanceOf(WebSocketClientError);
		expect(reason).toMatchObject({ code: "CONNECT_FAILED", message: "The URL function failed: 401", cause: error });
		expect(events).toEqual(["connecting", "waiting", "close 1006 The URL function failed", "reconnecting 1"]);
		expect(warn).toHaveBeenCalledExactlyOnceWith("[WebSocketClient]", "The URL function failed: 401");
		expect(MockWebSocket.instances).toHaveLength(0);

		client.send("kept");
		await vi.advanceTimersByTimeAsync(1000);
		MockWebSocket.last.simulateOpen();
		expect(MockWebSocket.last.sent).toEqual(["kept"]);
		client.close();
	});

	it("uses up the attempts", async () => {
		const client = create(() => Promise.reject(error), { reconnectRetryMaxNumber: 2, backoffBase: 10 });
		const failed = vi.fn();
		client.on("reconnectfailed", failed);
		client.connect();
		await vi.advanceTimersByTimeAsync(100);
		expect(failed).toHaveBeenCalledExactlyOnceWith({ attempts: 2 });
		expect(client.state).toMatchObject({ kind: "closed", reason: "exhausted" });
	});

	it("asks reconnectPolicy", async () => {
		const reconnectPolicy = vi.fn(() => false);
		const client = create(() => Promise.reject(error), { reconnectPolicy });
		client.connect();
		await vi.advanceTimersByTimeAsync(0);
		expect(reconnectPolicy).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 1006 }), 1);
		expect(client.state).toMatchObject({ kind: "closed", reason: "policy" });
	});

	it.each([
		["close", ["connecting", "closed", "close 1006 The URL function failed"]],
		["connect", ["connecting", "connecting", "close 1006 The URL function failed"]],
		["restart", ["connecting", "connecting", "close 1006 The URL function failed"]],
	] as const)("%s() inside reconnectPolicy wins, with one close event", async (method, expected) => {
		const { url, calls, settle } = manual();
		const client = create(url, {
			reconnectPolicy: () => {
				client[method]();
				return true;
			},
		});
		const events = record(client);
		client.connect();
		await flush();
		await settle(0, "reject", error);
		await flush();
		expect(events).toEqual(expected);
		expect(calls).toHaveLength(method === "close" ? 1 : 2);
		client.close();
	});

	it.each([undefined, null, 5, {}])("stops for good when it returns %s", async (value) => {
		const client = create(() => value as unknown as string);
		const events = record(client);
		const reason = await client.connect().catch((e) => e);
		expect(reason).toMatchObject({
			code: "INVALID_SOCKET",
			message: `The URL function must return a string, got ${value === null ? "null" : typeof value}`,
		});
		expect(events).toEqual(["connecting", "closed", "close 1006 The socket could not be created"]);
		expect(MockWebSocket.instances).toHaveLength(0);
		expect(client.url).toBe("");
	});

	it("stops for good when the socket refuses the URL", async () => {
		const Picky = class extends MockWebSocket {
			constructor(url: string) {
				if (url === "nonsense") throw new SyntaxError("bad url");
				super(url);
			}
		};
		const client = create(async () => "nonsense", { WebSocketImpl: Picky as unknown as WebSocketConstructor });
		const events = record(client);
		await expect(client.connect()).rejects.toMatchObject({
			code: "INVALID_SOCKET",
			cause: { message: "bad url" },
		});
		expect(events).toEqual(["connecting", "closed", "close 1006 The socket could not be created"]);

		// With a string there was no `connecting` either, so nothing to close.
		const fixed = create("nonsense", { WebSocketImpl: Picky as unknown as WebSocketConstructor });
		const seen = record(fixed);
		fixed.connect();
		expect(seen).toEqual(["closed"]);
	});
});

describe("replacing a connection when the function fails at once", () => {
	const flaky = () => {
		let calls = 0;
		return () => {
			if (++calls > 1) throw new Error("no token");
			return "ws://x";
		};
	};

	it("restart() reports the old close before the failed attempt", async () => {
		const client = create(flaky());
		client.connect();
		await flush();
		MockWebSocket.last.simulateOpen();
		const events = record(client);
		client.restart();
		await flush();
		expect(events).toEqual([
			"connecting",
			"close 1000 Client restart",
			"waiting",
			"close 1006 The URL function failed",
			"reconnecting 1",
		]);
		client.close();
	});

	it("so does connect() during close()", async () => {
		const client = create(flaky());
		client.connect();
		await flush();
		MockWebSocket.last.simulateOpen();
		client.close(4000, "bye");
		const events = record(client);
		client.connect();
		await flush();
		expect(events).toEqual([
			"connecting",
			"close 4000 bye",
			"waiting",
			"close 1006 The URL function failed",
			"reconnecting 1",
		]);
		client.close();
	});

	it("close() from the listener of the old close keeps the function from being called", async () => {
		const url = vi.fn(() => "ws://x");
		const client = create(url);
		client.connect();
		await flush();
		MockWebSocket.last.simulateOpen();
		client.once("close", () => client.close());
		client.restart();
		await flush();
		expect(url).toHaveBeenCalledTimes(1);
		expect(client.state).toEqual({ kind: "closed", reason: "client" });
	});

	it("connect() inside reconnectPolicy reports the lost connection first", async () => {
		let reconnected = false;
		const client = create(flaky(), {
			reconnectPolicy: () => {
				if (!reconnected) client.connect();
				reconnected = true;
				return true;
			},
		});
		client.connect();
		await flush();
		const events = record(client);
		MockWebSocket.last.simulateClose(1006, "lost");
		await flush();
		expect(events).toEqual([
			"connecting",
			"close 1006 lost",
			"waiting",
			"close 1006 The URL function failed",
			"reconnecting 1",
		]);
		client.close();
	});
});

describe("while the URL is pending", () => {
	it("close() ends the attempt, and a late URL is ignored", async () => {
		const { url, settle } = manual();
		const client = create(url);
		const events = record(client);
		const connected = client.connect().catch((e) => e.code);
		await flush();
		client.close(4000, "bye");
		expect(await connected).toBe("CLOSED_BY_CLIENT");
		await settle(0, "resolve", "ws://late");
		expect(events).toEqual(["connecting", "closed", "close 4000 bye"]);
		expect(MockWebSocket.instances).toHaveLength(0);
		expect(client.url).toBe("");
	});

	it("close() without arguments reports code 1000", () => {
		const client = create(manual().url);
		const events = record(client);
		client.connect();
		client.close();
		expect(events.at(-1)).toBe("close 1000 ");
	});

	it("a late failure is ignored too", async () => {
		const { url, settle } = manual();
		const warn = vi.fn();
		const client = create(url, { logger: { warn } });
		const events = record(client);
		client.connect();
		await flush();
		client.close();
		await settle(0, "reject", new Error("late"));
		expect(events).toEqual(["connecting", "closed", "close 1000 "]);
		expect(warn).not.toHaveBeenCalled();
	});

	it("shutdown() resolves right away", async () => {
		const client = create(manual().url);
		client.connect();
		await client.shutdown();
		expect(client.state).toEqual({ kind: "closed", reason: "client" });
	});

	it("restart() asks for a new URL and uses only that one", async () => {
		const { url, settle } = manual();
		const client = create(url);
		const events = record(client);
		const connected = client.connect();
		await flush();
		client.restart();
		await flush();
		await settle(1, "resolve", "ws://second");
		await settle(0, "resolve", "ws://first");
		expect(urls()).toEqual(["ws://second"]);
		MockWebSocket.last.simulateOpen();
		await connected;
		expect(events).toEqual(["connecting", "connecting", "close 1000 Client restart", "open", "open event"]);
		client.close();
	});

	it("restart() of an open connection drops the old socket at once", async () => {
		const { url, settle } = manual();
		const client = create(url);
		client.connect();
		await flush();
		await settle(0, "resolve", "ws://x");
		const first = MockWebSocket.last;
		first.simulateOpen();
		client.restart();
		expect(first.closeCalls).toHaveLength(1);
		expect(client.send("later")).toBe(true);
		expect(first.sent).toEqual([]);
		client.close();
	});

	it("close() from a `connecting` listener keeps the function from being called", async () => {
		const url = vi.fn(() => "ws://x");
		const client = create(url);
		client.on("statechange", ({ next }) => {
			if (next.kind === "connecting") client.close();
		});
		client.connect();
		await flush();
		expect(url).not.toHaveBeenCalled();
		expect(client.state).toEqual({ kind: "closed", reason: "client" });
	});

	it("close() from the function itself wins", async () => {
		const client = create(() => {
			client.close();
			return "ws://x";
		});
		client.connect();
		await flush();
		expect(MockWebSocket.instances).toHaveLength(0);
		expect(client.state).toEqual({ kind: "closed", reason: "client" });
	});
});

describe("a URL from a function may contain a token, so it", () => {
	it("is not in the debug log", async () => {
		const debug = vi.fn();
		const client = create(() => "ws://x/?token=secret", { debug: true, logger: { debug } });
		client.connect();
		await flush();
		client.close();
		expect(debug).toHaveBeenCalledWith("[WebSocketClient url()] idle → connecting");
		expect(JSON.stringify(debug.mock.calls)).not.toContain("secret");
	});

	it("is only in the cause of the error when the socket refuses it", async () => {
		// Like `ws` and browsers, which quote the URL.
		const Refusing = class {
			constructor(url: string) {
				throw new SyntaxError(`Invalid URL: ${url}`);
			}
		};
		const options = { WebSocketImpl: Refusing as unknown as WebSocketConstructor };
		const log = vi.fn();
		const logger = { debug: log, info: log, warn: log, error: log };
		const client = create(() => "x?token=secret", { ...options, logger, debug: true });
		client.send("queued"); // dropped with a log of its own
		await expect(client.connect()).rejects.toMatchObject({
			code: "INVALID_SOCKET",
			message: "The socket could not be created, see `cause`",
			cause: { message: "Invalid URL: x?token=secret" },
		});
		expect(client.send("late")).toBe(false);
		const logged = log.mock.calls.map((call) => call.map(String).join(" "));
		expect(logged).toContain("[WebSocketClient] The socket could not be created, see `cause`");
		expect(logged).toContain(
			"[WebSocketClient] 1 queued message(s) dropped: The socket could not be created, see `cause`",
		);
		expect(logged.join()).not.toContain("secret");
	});

	it("does not hide the reason when there is nothing to protect", async () => {
		const error = vi.fn();
		const Refusing = class {
			constructor(url: string) {
				throw new SyntaxError(`Invalid URL: ${url}`);
			}
		};
		const options = { WebSocketImpl: Refusing as unknown as WebSocketConstructor, logger: { error } };
		create("fixed", options).connect();
		create(() => 5 as unknown as string, options).connect();
		await flush();
		expect(error.mock.calls).toEqual([
			["[WebSocketClient]", "Invalid URL: fixed"],
			["[WebSocketClient]", "The URL function must return a string, got number"],
		]);
	});
});

it("keeps `url` an ordinary property, which plain JavaScript could assign before restart()", () => {
	const client = create("ws://old");
	expect(Object.keys(client)).toContain("url");
	client.connect();
	(client as { url: string }).url = "ws://new";
	client.restart();
	expect(MockWebSocket.last.url).toBe("ws://new");
	client.close();
});

it("does not call the function without a WebSocket implementation", async () => {
	vi.stubGlobal("WebSocket", undefined);
	const url = vi.fn(() => "ws://x");
	const client = new WebSocketClient(url, undefined, { logger: {} });
	await expect(client.connect()).rejects.toMatchObject({ code: "NO_IMPLEMENTATION" });
	expect(url).not.toHaveBeenCalled();
	vi.unstubAllGlobals();
});
