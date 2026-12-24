// User code that runs inside an operation of the client (a policy, a codec, a logger, the socket
// itself) and changes its state. The newest decision wins and nothing is lost, repeated or left over.
import vm from "node:vm";
import WebSocketClient, {
	type ClientEvents,
	type Clock,
	type WebSocketClientOptions,
	type WebSocketConstructor,
} from "../index.ts";
import { MockWebSocket } from "./helpers/MockWebSocket.ts";

const impl = (Impl: unknown) => ({ WebSocketImpl: Impl as WebSocketConstructor });
const create = (options: WebSocketClientOptions = {}) =>
	new WebSocketClient("ws://x", undefined, { ...impl(MockWebSocket), logger: {}, backoffJitter: 0, ...options });

function open(client: WebSocketClient) {
	client.connect().catch(() => {});
	MockWebSocket.last.simulateOpen();
	return MockWebSocket.last;
}

/** Codes of the `close` events so far. */
function closes(client: WebSocketClient) {
	const codes: number[] = [];
	client.on("close", ({ code }) => codes.push(code));
	return codes;
}

/** Settled state of a promise, without waiting for it. */
async function outcome(promise: Promise<unknown>) {
	let result = "pending";
	promise.then(
		() => {
			result = "resolved";
		},
		(error) => {
			result = error.code;
		},
	);
	await vi.advanceTimersByTimeAsync(0);
	return result;
}

/** Calls `onclose` from inside `close()`. */
class SyncCloseSocket extends MockWebSocket {
	override close(code?: number, reason?: string) {
		if (this.readyState === MockWebSocket.CLOSED) return;
		super.close(code, reason);
		this.simulateClose(code ?? 1000, reason);
	}
}

const closedByClient = { kind: "closed", reason: "client" };

beforeEach(() => {
	vi.useFakeTimers();
	MockWebSocket.reset();
});
afterEach(() => {
	expect(vi.getTimerCount(), "timers left over").toBe(0);
	vi.useRealTimers();
});

describe("a socket that changes while the queue is written", () => {
	/** Like a browser: ignores messages once it is not OPEN, without an error. */
	class SilentSocket extends MockWebSocket {
		override send(data: unknown) {
			if (this.readyState === MockWebSocket.OPEN) super.send(data);
		}
	}

	it("keeps messages after the socket starts closing, and sends them once after the reconnect", async () => {
		const client = create(impl(SilentSocket));
		const sends = ["a", "b", "c"].map((data) => client.sendAsync(data));
		client.connect();
		const first = MockWebSocket.last;
		first.onSend = () => {
			first.readyState = MockWebSocket.CLOSING;
		};
		first.simulateOpen();
		expect(first.sent).toEqual(["a"]);
		expect(await Promise.all(sends.map(outcome))).toEqual(["resolved", "pending", "pending"]);
		expect(client.getQueueSize()).toBe(2);

		first.simulateClose();
		await vi.advanceTimersByTimeAsync(1000);
		MockWebSocket.last.simulateOpen();
		await Promise.all(sends);
		expect(MockWebSocket.last.sent).toEqual(["b", "c"]);
		client.close();
	});

	it("drops the rest when the client is closed during a write, without an `open` event", async () => {
		const client = create();
		const opened = vi.fn();
		client.on("open", opened);
		const sends = [client.sendAsync("a"), client.sendAsync("b")];
		client.connect().catch(() => {});
		const socket = MockWebSocket.last;
		socket.onSend = () => client.close();
		socket.simulateOpen();
		expect(await Promise.all(sends.map(outcome))).toEqual(["CLOSED_BY_CLIENT", "CLOSED_BY_CLIENT"]);
		expect(opened).not.toHaveBeenCalled();
		expect(client.state.kind).toBe("closing");
	});

	it("does not buffer a direct send that failed because it closed the client", async () => {
		const client = create();
		const socket = open(client);
		socket.onSend = () => {
			client.close();
			throw new Error("gone");
		};
		expect(await outcome(client.sendAsync("a"))).toBe("CLOSED_BY_CLIENT");
		expect(client.getQueueSize()).toBe(0);
	});

	it("reports ABORTED when a failed direct send also aborted the signal", async () => {
		const client = create();
		const socket = open(client);
		const controller = new AbortController();
		socket.onSend = () => {
			controller.abort();
			socket.readyState = MockWebSocket.CLOSING;
			throw new Error("gone");
		};
		expect(await outcome(client.sendAsync("a", { signal: controller.signal }))).toBe("ABORTED");
		expect(client.getQueueSize()).toBe(0);
	});

	it("sends a message from inside a write after the ones already queued", () => {
		const client = create();
		client.send("a");
		client.send("b");
		client.connect();
		const socket = MockWebSocket.last;
		socket.onSend = (data) => {
			if (data === "a") client.send("c");
		};
		socket.simulateOpen();
		expect(socket.sent).toEqual(["a", "b", "c"]);
		client.close();
	});

	it("logs a queued message the socket refuses, and one it could not take before closing", () => {
		const error = vi.fn();
		const client = create({ logger: { error } });
		client.send("a");
		client.send("b");
		client.connect();
		const socket = MockWebSocket.last;
		const refusal = new Error("no");
		socket.onSend = (data) => {
			if (data === "b") socket.readyState = MockWebSocket.CLOSING;
			throw refusal;
		};
		socket.simulateOpen();
		expect(error.mock.calls).toEqual([
			["[WebSocketClient] failed to send queued message, message dropped:", refusal],
			["[WebSocketClient] failed to send queued message:", refusal],
		]);
		expect(client.getQueueSize()).toBe(1);
		client.close();
	});

	it("continues on the new socket when a write restarts the client", async () => {
		const client = create();
		const sends = [client.sendAsync("a"), client.sendAsync("b")];
		client.connect();
		const first = MockWebSocket.last;
		first.onSend = () => client.restart();
		first.simulateOpen();
		expect(first.sent).toEqual(["a"]);
		MockWebSocket.last.simulateOpen();
		await Promise.all(sends);
		expect(MockWebSocket.last.sent).toEqual(["b"]);
		client.close();
	});
});

describe.each(["close event", "heartbeat timeout"])("reconnect hooks that change the state, after a %s", (cause) => {
	const code = 1006;
	/** Opens a client, loses the connection and runs `act` inside the hook. */
	async function lose(hook: "reconnectPolicy" | "backoff", act: (client: WebSocketClient) => void) {
		const calls: string[] = [];
		const run = (name: string) => {
			calls.push(name);
			if (name === hook) act(client);
		};
		const client: WebSocketClient = create({
			reconnectPolicy: () => {
				run("reconnectPolicy");
				return true;
			},
			backoff: {
				delay: () => {
					run("backoff");
					return 100;
				},
			},
			heartbeatTimeout: cause === "heartbeat timeout" ? 50 : 0,
		});
		const codes = closes(client);
		const reconnecting = vi.fn();
		client.on("reconnecting", reconnecting);
		const socket = open(client);
		if (cause === "close event") socket.simulateClose(code);
		else await vi.advanceTimersByTimeAsync(50);
		return { client, socket, codes, calls, reconnecting };
	}

	describe.each(["reconnectPolicy", "backoff"] as const)("%s", (hook) => {
		it("close() stops the client, with one close event", async () => {
			const { client, socket, codes, calls, reconnecting } = await lose(hook, (c) => c.close());
			expect(client.state).toEqual(closedByClient);
			expect(codes).toEqual([code]);
			expect(calls.at(-1), "no further hook is asked").toBe(hook);
			expect(reconnecting).not.toHaveBeenCalled();
			socket.simulateClose(1000);
			await vi.advanceTimersByTimeAsync(60_000);
			expect(codes).toEqual([code]);
			expect(MockWebSocket.instances).toHaveLength(1);
		});

		it("shutdown() resolves without a limit", async () => {
			let done: Promise<void> | undefined;
			const { client, codes } = await lose(hook, (c) => {
				done = c.shutdown(Number.POSITIVE_INFINITY);
			});
			await done;
			expect(client.state).toEqual(closedByClient);
			expect(codes).toEqual([code]);
		});

		it.each(["restart", "connect"] as const)("%s() keeps its new socket", async (method) => {
			let opened: Promise<void> | undefined;
			const { client, codes, reconnecting } = await lose(hook, (c) => {
				opened = c[method]() ?? c.connect();
			});
			expect(client.state).toEqual({ kind: "connecting", attempt: 0 });
			expect(MockWebSocket.instances).toHaveLength(2);
			expect(codes).toEqual([code]);
			expect(reconnecting).not.toHaveBeenCalled();
			MockWebSocket.last.simulateOpen();
			await opened;
			expect(client.isConnected()).toBe(true);
			client.close();
		});

		it("close() and then connect() starts over", async () => {
			const { client, codes } = await lose(hook, (c) => {
				c.close();
				c.connect().catch(() => {});
			});
			expect(client.state.kind).toBe("connecting");
			expect(codes).toEqual([code]);
			client.close();
		});

		it("a throw after close() is only logged", async () => {
			const { client, codes } = await lose(hook, (c) => {
				c.close();
				throw new Error("late");
			});
			expect(client.state).toEqual(closedByClient);
			expect(codes).toEqual([code]);
		});
	});
});

it("connect() from a policy that then refuses to reconnect still gets its own attempt", async () => {
	let opened: Promise<void> | undefined;
	const client: WebSocketClient = create({
		reconnectPolicy: () => {
			opened = client.connect();
			return false;
		},
	});
	client.connect().catch(() => {});
	MockWebSocket.last.simulateFailure();
	MockWebSocket.last.simulateOpen();
	await opened;
	expect(client.isConnected()).toBe(true);
	client.close();
});

describe("a message whose encoding changes the client", () => {
	const variants: Array<[string, (act: () => void) => { data: unknown; options?: WebSocketClientOptions }]> = [
		["toJSON()", (act) => ({ data: { toJSON: () => [act()].length } })],
		[
			"a getter",
			(act) => ({
				data: {
					get value() {
						act();
						return 5;
					},
				},
			}),
		],
		[
			"a codec",
			(act) => ({ data: 5, options: { codec: { encode: () => String([act()].length), decode: (raw) => raw } } }),
		],
	];

	describe.each(variants)("%s", (_name, variant) => {
		it.each(["idle", "open"])("is dropped after close() while %s, also when it connects again", async (state) => {
			let act = () => {};
			const { data, options } = variant(() => act());
			const client = create(options);
			act = () => {
				client.close();
				client.connect().catch(() => {});
			};
			if (state === "open") open(client);
			expect(client.send(data)).toBe(false);
			expect(await outcome(client.sendAsync(data, { timeout: 0 }))).toBe("CLOSED_BY_CLIENT");
			expect(client.getQueueSize()).toBe(0);
			MockWebSocket.last.simulateOpen();
			expect(MockWebSocket.instances.flatMap((ws) => ws.sent)).toEqual([]);
			client.close();
		});

		it("survives restart(), like every buffered message", () => {
			let act = () => {};
			const { data, options } = variant(() => act());
			const client = create(options);
			open(client);
			act = () => client.restart();
			expect(client.send(data)).toBe(true);
			MockWebSocket.last.simulateOpen();
			expect(MockWebSocket.last.sent).toHaveLength(1);
			client.close();
		});

		it("is not sent once the signal is aborted", async () => {
			const controller = new AbortController();
			const { data, options } = variant(() => controller.abort("stop"));
			const client = create(options);
			const socket = open(client);
			await expect(client.sendAsync(data, { signal: controller.signal })).rejects.toMatchObject({
				code: "ABORTED",
				cause: "stop",
			});
			expect(socket.sent).toEqual([]);
			client.close();
		});
	});

	it("is dropped when its encoding filled the queue", async () => {
		const client = create({ maxQueueSize: 1 });
		const nested = { toJSON: () => String(client.send("first")) };
		expect(client.send(nested)).toBe(false);
		expect(client.getQueueSize()).toBe(1);
		client.close();
		const other = create({ maxQueueSize: 1 });
		expect(await outcome(other.sendAsync({ toJSON: () => String(other.send("first")) }))).toBe("QUEUE_FULL");
	});

	it("is not encoded when there is no room for it", async () => {
		const encode = vi.fn(String);
		const client = create({ maxQueueSize: 1, codec: { encode, decode: (raw) => raw } });
		expect(client.send(1)).toBe(true);
		expect(client.send(2)).toBe(false);
		expect(await outcome(client.sendAsync(3))).toBe("QUEUE_FULL");
		expect(encode).toHaveBeenCalledTimes(1);
	});
});

describe("implementations that close at once", () => {
	it.each(["connecting", "open"])("close() ends closed while %s, with one close event", async (state) => {
		const client = create(impl(SyncCloseSocket));
		const codes = closes(client);
		const states: string[] = [];
		client.on("statechange", ({ next }) => states.push(next.kind));
		client.connect().catch(() => {});
		if (state === "open") MockWebSocket.last.simulateOpen();
		client.close(4000, "bye");
		expect(client.state).toEqual(closedByClient);
		expect(states.slice(-2)).toEqual(["closing", "closed"]);
		expect(codes).toEqual([4000]);
	});

	it("shutdown() without a limit resolves", async () => {
		const client = create(impl(SyncCloseSocket));
		open(client);
		await client.shutdown(Number.POSITIVE_INFINITY);
		expect(client.state).toEqual(closedByClient);
	});

	it("errorPolicy close reconnects", () => {
		const client = create({ ...impl(SyncCloseSocket), errorPolicy: "close" });
		const codes = closes(client);
		open(client).simulateError();
		expect(client.state.kind).toBe("waiting");
		expect(codes).toEqual([1000]);
		client.close();
	});

	it("closes the old socket with the given code when a listener replaces it first", () => {
		const client = create();
		const socket = open(client);
		client.on("statechange", ({ next }) => {
			if (next.kind === "closing") client.restart();
		});
		client.close(4001, "bye");
		expect(socket.closeCalls).toEqual([{ code: 4001, reason: "bye" }]);
		expect(client.state.kind).toBe("connecting");
		MockWebSocket.last.simulateFailure();
		client.close();
	});
});

describe("implementations that cannot be closed", () => {
	class StuckSocket extends MockWebSocket {
		override close() {
			throw new Error("cannot close");
		}
	}

	it("close() and shutdown() still end closed, with one close event", async () => {
		const client = create(impl(StuckSocket));
		const codes = closes(client);
		const socket = open(client);
		await client.shutdown(Number.POSITIVE_INFINITY);
		expect(client.state).toEqual(closedByClient);
		socket.simulateClose();
		expect(codes).toEqual([1006]);
	});

	it("errorPolicy close reconnects", () => {
		const client = create({ ...impl(StuckSocket), errorPolicy: "close" });
		open(client).simulateError();
		expect(client.state.kind).toBe("waiting");
		client.close();
	});

	it("restart() from the policy reports only the close of the lost socket", () => {
		const client: WebSocketClient = create({
			...impl(StuckSocket),
			errorPolicy: "close",
			reconnectPolicy: () => {
				client.restart();
				return true;
			},
		});
		const reasons: string[] = [];
		client.on("close", ({ reason }) => reasons.push(reason));
		open(client).simulateError();
		expect(client.state.kind).toBe("connecting");
		expect(reasons).toEqual(["The socket could not be closed"]);
		client.close();
	});
});

describe("shutdown() deadlines", () => {
	it("leave nothing behind, however many there are", async () => {
		const client = create();
		const socket = open(client);
		const waits = Array.from({ length: 50 }, (_, i) => client.shutdown(i + 1));
		const unlimited = client.shutdown(Number.POSITIVE_INFINITY);
		const { closeWaiters } = (client as unknown as { current: { connection: { closeWaiters: Set<unknown> } } }).current
			.connection;
		expect(closeWaiters.size).toBe(51);
		await vi.advanceTimersByTimeAsync(50);
		await Promise.all(waits);
		expect(closeWaiters.size, "only the one without a deadline").toBe(1);
		expect(client.state.kind, "the timeout does not end the closing").toBe("closing");
		expect(await outcome(unlimited)).toBe("pending");
		socket.simulateClose(1000);
		await unlimited;
		expect(closeWaiters.size).toBe(0);
	});

	it("wait for their own connection, not for an earlier one", async () => {
		const client = create();
		const first = open(client);
		let second: Promise<void> | undefined;
		client.on("statechange", ({ next }) => {
			if (next.kind !== "closed" || second) return;
			client.connect().catch(() => {});
			second = client.shutdown(Number.POSITIVE_INFINITY);
		});
		client.close();
		first.simulateClose(1000);
		expect(await outcome(second as Promise<void>)).toBe("pending");
		MockWebSocket.last.simulateClose(1000);
		await second;
	});
});

describe("a logger that throws", () => {
	const fail = () => {
		throw new Error("logger");
	};
	const logger = { debug: fail, info: fail, warn: fail, error: fail };

	it("does not interrupt close(): every promise settles and every listener is removed", async () => {
		const client = create({ logger, debug: true });
		const { signal } = new AbortController();
		const remove = vi.spyOn(signal, "removeEventListener");
		client.send("plain");
		const first = client.sendAsync("a", { signal });
		client.send("plain");
		const second = client.sendAsync("b", { signal });
		client.close();
		expect(client.state).toEqual(closedByClient);
		expect(await Promise.all([first, second].map(outcome))).toEqual(["CLOSED_BY_CLIENT", "CLOSED_BY_CLIENT"]);
		expect(remove).toHaveBeenCalledTimes(2);
		expect(client.send("late")).toBe(false);
	});

	it("does not interrupt a fatal error", async () => {
		const client = create({
			logger,
			...impl(
				class {
					constructor() {
						throw new Error("bad url");
					}
				},
			),
		});
		await expect(client.connect()).rejects.toMatchObject({ code: "INVALID_SOCKET" });
		expect(client.state).toMatchObject({ kind: "closed", reason: "fatal" });
	});

	it("keeps `this` for loggers that are class instances", () => {
		class Log {
			lines: unknown[] = [];
			warn(...args: unknown[]) {
				this.lines.push(args);
			}
		}
		const log = new Log();
		const client = create({ logger: log });
		client.send("a");
		client.send("b");
		client.close();
		expect(log.lines).toEqual([["[WebSocketClient] 2 queued message(s) dropped:", "Connection closed by client"]]);
	});

	it("hears about messages dropped when reconnecting stops, and nothing when there are none", () => {
		const warn = vi.fn();
		const client = create({ logger: { warn }, reconnectPolicy: () => false });
		client.send("a");
		client.connect().catch(() => {});
		MockWebSocket.last.simulateFailure();
		expect(warn.mock.calls).toEqual([
			["[WebSocketClient] 1 queued message(s) dropped:", "Connection closed (code 1006)"],
		]);
		client.close();
		expect(warn).toHaveBeenCalledTimes(1);
	});

	it("can close the client on a heartbeat timeout", async () => {
		const client: WebSocketClient = create({ heartbeatTimeout: 50, logger: { warn: () => client.close() } });
		const codes = closes(client);
		open(client);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(client.state).toEqual(closedByClient);
		expect(codes).toEqual([1006]);
		expect(MockWebSocket.instances).toHaveLength(1);
	});

	it("hears about a heartbeat timeout, whatever happens next", async () => {
		const warn = vi.fn();
		open(create({ heartbeatTimeout: 50, shouldReconnect: false, logger: { warn } }));
		await vi.advanceTimersByTimeAsync(50);
		expect(warn.mock.calls).toEqual([["[WebSocketClient] heartbeat timeout: nothing received for 50 ms"]]);
	});

	it("can connect again when the client gives up", async () => {
		let opened: Promise<void> | undefined;
		const client: WebSocketClient = create({
			backoff: { delay: () => null },
			logger: {
				warn: () => {
					opened = client.connect();
				},
			},
		});
		const failed = vi.fn();
		client.on("reconnectfailed", failed);
		open(client).simulateClose();
		expect(client.state.kind).toBe("connecting");
		expect(failed).not.toHaveBeenCalled();
		MockWebSocket.last.simulateOpen();
		await opened;
		client.close();
	});

	it("can close the client when sendAsync() fails", async () => {
		const client: WebSocketClient = create({ logger: { error: () => client.close() } });
		const socket = open(client);
		socket.onSend = () => {
			socket.readyState = MockWebSocket.CLOSING;
			throw new Error("gone");
		};
		expect(await outcome(client.sendAsync("a"))).toBe("CLOSED_BY_CLIENT");
		expect(client.getQueueSize()).toBe(0);
	});

	it("cannot slip a message into the queue while the client closes", () => {
		const client: WebSocketClient = create({
			logger: { warn: vi.fn().mockImplementationOnce(() => client.send("from the logger")) },
		});
		client.send("a");
		client.close();
		expect(client.getQueueSize()).toBe(0);
	});
});

describe("setting up a socket", () => {
	const broken = (property: "binaryType" | "onmessage") =>
		class extends MockWebSocket {
			constructor(url: string) {
				super(url);
				Object.defineProperty(this, property, {
					set: (value) => {
						if (value) throw new Error(`no ${property}`);
					},
				});
			}
		};

	it.each(["binaryType", "onmessage"] as const)("fails and closes the socket when %s throws", async (property) => {
		const client = create({ ...impl(broken(property)), binaryType: "arraybuffer" });
		await expect(client.connect()).rejects.toMatchObject({ code: "INVALID_SOCKET", message: `no ${property}` });
		expect(client.state).toMatchObject({ kind: "closed", reason: "fatal" });
		expect(MockWebSocket.last.closeCalls).toHaveLength(1);
		const listener = vi.fn();
		client.on("error", listener);
		client.on("close", listener);
		MockWebSocket.last.simulateFailure();
		expect(listener).not.toHaveBeenCalled();
	});

	it("survives handlers that can never be set", async () => {
		class Frozen extends MockWebSocket {
			constructor(url: string) {
				super(url);
				for (const name of ["onopen", "onmessage", "onerror", "onclose"]) {
					Object.defineProperty(this, name, { value: null, writable: false });
				}
			}
		}
		const client = create(impl(Frozen));
		await expect(client.connect()).rejects.toMatchObject({ code: "INVALID_SOCKET" });
		expect(MockWebSocket.last.closeCalls).toHaveLength(1);
	});

	it.each([false, true])("respects close() called by the constructor (which then throws: %s)", async (throws) => {
		const client: WebSocketClient = create(
			impl(
				class extends MockWebSocket {
					constructor(url: string) {
						super(url);
						client.close();
						if (throws) throw new Error("late");
					}
				},
			),
		);
		await expect(client.connect()).rejects.toMatchObject({ code: "CLOSED_BY_CLIENT" });
		expect(client.state).toEqual(closedByClient);
		expect(MockWebSocket.last.closeCalls).toHaveLength(throws ? 0 : 1);
	});
});

it("a reconnectPolicy that throws something without a string form stops the client", () => {
	const client = create({
		reconnectPolicy: () => {
			throw Object.create(null);
		},
	});
	open(client).simulateClose();
	expect(client.state).toMatchObject({
		reason: "fatal",
		error: { message: "reconnectPolicy or backoff failed: Unknown error" },
	});
});

it("a ping that closes the client is not sent", async () => {
	const client: WebSocketClient = create({
		heartbeatInterval: 10,
		pingMessage: () => {
			client.close();
			return "ping";
		},
	});
	const socket = open(client);
	await vi.advanceTimersByTimeAsync(10);
	expect(socket.sent).toEqual([]);
});

describe("listeners", () => {
	it.each(["open", "close", "error"] as const)(
		"clearing the legacy %s handler keeps on() of the same function",
		(type) => {
			const client = create();
			const handler = vi.fn();
			const slot = `on${type[0]?.toUpperCase()}${type.slice(1)}` as "onOpen";
			client.on(type, handler as (payload: ClientEvents[typeof type]) => void);
			client[slot] = handler;
			client[slot] = undefined;
			open(client).simulateFailure();
			expect(handler).toHaveBeenCalledTimes(1);
			client.close();
		},
	);

	it("a listener replaced during a nested event gets neither event twice", () => {
		const client = create();
		const seen: string[] = [];
		const second = ({ next }: ClientEvents["statechange"]) => seen.push(`second ${next.kind}`);
		client.once("statechange", ({ next }) => {
			seen.push(`first ${next.kind}`);
			client.close();
			client.on("statechange", second);
		});
		client.connect().catch(() => {});
		expect(seen).toEqual(["first connecting", "second closing"]);
		client.off("statechange", second);
	});
});

describe("time", () => {
	const system = (): Clock => ({
		now: () => Date.now(),
		setTimeout: (fn, ms) => setTimeout(fn, ms),
		clearTimeout: (id) => clearTimeout(id as number),
		setInterval: (fn, ms) => setInterval(fn, ms),
		clearInterval: (id) => clearInterval(id as number),
	});
	/** The attempt number after a first retry that stayed open for 10 ms, with the system clock moved meanwhile. */
	function attemptAfterJump(clock: Clock | undefined) {
		const client = create({ backoffBase: 100, resetBackoffAfter: 5000, ...(clock ? { clock } : {}) });
		open(client).simulateClose();
		vi.advanceTimersByTime(100);
		MockWebSocket.last.simulateOpen();
		vi.advanceTimersByTime(10);
		vi.setSystemTime(Date.now() + 3_600_000);
		MockWebSocket.last.simulateClose();
		const { retryNumber } = client;
		client.close();
		return retryNumber;
	}

	it("a corrected system clock does not reset the backoff", () => {
		expect(attemptAfterJump(undefined)).toBe(2);
		expect(attemptAfterJump({ ...system(), monotonic: () => performance.now() })).toBe(2);
	});

	it("a custom clock without monotonic() uses now()", () => {
		expect(attemptAfterJump(system())).toBe(1);
	});

	it("works without a global performance", () => {
		vi.stubGlobal("performance", undefined);
		try {
			expect(attemptAfterJump(undefined)).toBe(1);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe("binary data from another realm", () => {
	const foreign = (code: string) => vm.runInNewContext(code);

	it.each([
		["ArrayBuffer", "new Uint8Array([1, 2]).buffer"],
		["Uint8Array", "new Uint8Array([1, 2])"],
	])("%s is sent and copied as binary", (_name, code) => {
		const client = create();
		const data = foreign(code);
		expect(data instanceof ArrayBuffer || data instanceof Uint8Array).toBe(false);
		client.send(data);
		new Uint8Array(data.buffer ?? data).fill(9);
		const [sent] = open(client).sent;
		expect([...new Uint8Array(sent as ArrayBuffer)]).toEqual([1, 2]);
		client.close();
	});

	it("a Blob class without a tag, as in React Native, is sent as it is", () => {
		vi.stubGlobal("Blob", class {});
		try {
			const client = create();
			const blob = new Blob();
			expect(String(blob)).toBe("[object Object]");
			client.send(blob);
			expect(open(client).sent[0]).toBe(blob);
			client.close();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("works in a runtime without Blob", () => {
		vi.stubGlobal("Blob", undefined);
		try {
			const client = create();
			client.send({ a: 1 });
			expect(open(client).sent).toEqual(['{"a":1}']);
			client.close();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("SharedArrayBuffer is refused", () => {
		const client = create();
		expect(client.send(foreign("new SharedArrayBuffer(2)"))).toBe(false);
		expect(client.send(foreign("new Uint8Array(new SharedArrayBuffer(2))"))).toBe(false);
	});
});
