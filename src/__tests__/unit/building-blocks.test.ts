import type { Clock } from "../../clock.ts";
import { Connection, type ConnectionEvents } from "../../connection.ts";
import { TypedEmitter } from "../../emitter.ts";
import { Heartbeat } from "../../heartbeat.ts";
import { HandlerSlot } from "../../legacy.ts";
import { OutgoingQueue } from "../../queue.ts";
import { MockWebSocket } from "../helpers/MockWebSocket.ts";

/** Manual clock: time only moves through `advance()`. */
function manualClock() {
	let now = 0;
	let nextId = 1;
	const timers = new Map<number, { at: number; fn: () => void; every?: number }>();
	const clock: Clock & { advance(ms: number): void } = {
		now: () => now,
		setTimeout: (fn, ms) => {
			const id = nextId++;
			timers.set(id, { at: now + ms, fn });
			return id;
		},
		clearTimeout: (id) => timers.delete(id as number),
		setInterval: (fn, ms) => {
			const id = nextId++;
			timers.set(id, { at: now + ms, fn, every: ms });
			return id;
		},
		clearInterval: (id) => timers.delete(id as number),
		advance(ms) {
			const end = now + ms;
			for (;;) {
				const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
				if (!due) break;
				const [id, timer] = due;
				now = timer.at;
				if (timer.every) timer.at += timer.every;
				else timers.delete(id);
				timer.fn();
			}
			now = end;
		},
	};
	return clock;
}

describe("TypedEmitter", () => {
	type Events = { ping: number; pong: string };

	it("supports multiple listeners, off and unsubscribe", () => {
		const emitter = new TypedEmitter<Events>(vi.fn());
		const a = vi.fn();
		const b = vi.fn();
		const offA = emitter.on("ping", a);
		emitter.on("ping", b);
		emitter.emit("ping", 1);
		offA();
		emitter.off("ping", b);
		emitter.emit("ping", 2);
		expect(a).toHaveBeenCalledTimes(1);
		expect(b).toHaveBeenCalledTimes(1);
		expect(emitter.listenerCount("ping")).toBe(0);
	});

	it("once() fires a single time", () => {
		const emitter = new TypedEmitter<Events>(vi.fn());
		const listener = vi.fn();
		emitter.once("pong", listener);
		emitter.emit("pong", "a");
		emitter.emit("pong", "b");
		expect(listener).toHaveBeenCalledExactlyOnceWith("a");
	});

	it("isolates throwing listeners", () => {
		const onError = vi.fn();
		const emitter = new TypedEmitter<Events>(onError);
		const after = vi.fn();
		emitter.on("ping", () => {
			throw new Error("boom");
		});
		emitter.on("ping", after);
		emitter.emit("ping", 1);
		expect(onError).toHaveBeenCalledWith(expect.any(Error), "ping");
		expect(after).toHaveBeenCalledWith(1);
	});
});

describe("TypedEmitter: the same function in on() and once()", () => {
	it("each unsubscribe function removes only its own registration; off() removes both", () => {
		const emitter = new TypedEmitter<{ a: number }>(vi.fn());
		const fn = vi.fn();

		emitter.on("a", fn)();
		const offOn = emitter.on("a", fn);
		emitter.once("a", fn);
		offOn();
		emitter.emit("a", 1);
		emitter.emit("a", 2);
		expect(fn.mock.calls).toEqual([[1]]); // only the once()

		fn.mockClear();
		emitter.on("a", fn);
		emitter.once("a", fn)();
		emitter.emit("a", 3);
		emitter.emit("a", 4);
		expect(fn.mock.calls).toEqual([[3], [4]]); // only the on()

		fn.mockClear();
		emitter.once("a", fn);
		emitter.off("a", fn);
		emitter.emit("a", 5);
		expect(fn).not.toHaveBeenCalled();
		expect(emitter.listenerCount("a")).toBe(0);
	});
});

describe("OutgoingQueue", () => {
	it("is bounded", () => {
		const queue = new OutgoingQueue(1, manualClock());
		expect(queue.push("a")).toBe(true);
		expect(queue.push("b")).toBe(false);
		return expect(queue.pushAwaitable("c")).rejects.toMatchObject({ code: "QUEUE_FULL" });
	});

	it("drains in order and resolves awaitable items", async () => {
		const queue = new OutgoingQueue(10, manualClock());
		const written: unknown[] = [];
		queue.push("a");
		const b = queue.pushAwaitable("b");
		const socket = { send: (p: unknown) => written.push(p) };
		queue.drain(() => socket, vi.fn());
		await b;
		expect(written).toEqual(["a", "b"]);
		expect(queue.size).toBe(0);
	});

	it("keeps the head item when the socket went away while writing", () => {
		const queue = new OutgoingQueue(10, manualClock());
		queue.push("a");
		let open = true;
		const socket = {
			send: () => {
				open = false;
				throw new Error("socket");
			},
		};
		const onError = vi.fn();
		queue.drain(() => (open ? socket : undefined), onError);
		expect(onError.mock.calls).toEqual([[new Error("socket"), false]]);
		expect(queue.size).toBe(1);
	});

	it("drops an item the socket refuses while open, and continues", async () => {
		const queue = new OutgoingQueue(10, manualClock());
		const written: unknown[] = [];
		queue.push("bad");
		const awaited = queue.pushAwaitable("bad");
		queue.push("ok");
		const socket = {
			send: (p: unknown) => {
				if (p === "bad") throw new TypeError("nope");
				written.push(p);
			},
		};
		const onError = vi.fn();
		queue.drain(() => socket, onError);
		await expect(awaited).rejects.toMatchObject({ code: "SEND_FAILED" });
		// The awaited one is reported through its promise only.
		expect(onError.mock.calls).toEqual([[new TypeError("nope"), true]]);
		expect(written).toEqual(["ok"]);
	});

	it("asks for the socket before every write and pauses without one", () => {
		const queue = new OutgoingQueue(10, manualClock());
		for (const payload of ["a", "b", "c"]) queue.push(payload);
		const written: unknown[] = [];
		const socket = { send: (p: unknown) => written.push(p) };
		queue.drain(() => (written.length < 2 ? socket : undefined), vi.fn());
		expect(written).toEqual(["a", "b"]);
		expect(queue.size).toBe(1);
	});

	it("does not touch the next item when the current one is removed while it is written", async () => {
		const queue = new OutgoingQueue(10, manualClock());
		const controller = new AbortController();
		const first = queue.pushAwaitable("a", { signal: controller.signal });
		const second = queue.pushAwaitable("b");
		const written: unknown[] = [];
		const socket = {
			send: (p: unknown) => {
				if (p === "a") controller.abort();
				written.push(p);
			},
		};
		queue.drain(() => socket, vi.fn());
		await expect(first).rejects.toMatchObject({ code: "ABORTED" });
		await second;
		expect(written).toEqual(["a", "b"]);
	});

	it("writes messages added during a write once, after the others", () => {
		const queue = new OutgoingQueue(10, manualClock());
		const written: unknown[] = [];
		const socket = {
			send: (p: unknown) => {
				written.push(p);
				if (p !== "a") return;
				queue.push("c");
				queue.drain(() => socket, vi.fn());
			},
		};
		queue.push("a");
		queue.push("b");
		queue.drain(() => socket, vi.fn());
		expect(written).toEqual(["a", "b", "c"]);
	});

	it("times out and aborts awaitable items", async () => {
		const clock = manualClock();
		const queue = new OutgoingQueue(10, clock);
		const timedOut = queue.pushAwaitable("a", { timeout: 100 });
		const controller = new AbortController();
		const aborted = queue.pushAwaitable("b", { signal: controller.signal });
		controller.abort();
		clock.advance(100);
		await expect(timedOut).rejects.toMatchObject({ code: "TIMEOUT" });
		await expect(aborted).rejects.toMatchObject({ code: "ABORTED" });
		expect(queue.size).toBe(0);
	});

	it("rejectAll settles everything", async () => {
		const queue = new OutgoingQueue(10, manualClock());
		queue.push("a");
		const b = queue.pushAwaitable("b");
		expect(queue.rejectAll(new Error("closed")), "messages without a promise").toBe(1);
		await expect(b).rejects.toThrow("closed");
		expect(queue.size).toBe(0);
	});
});

describe("Heartbeat", () => {
	it("pings every interval and reports inactivity once", () => {
		const clock = manualClock();
		const sendPing = vi.fn();
		const onTimeout = vi.fn();
		const heartbeat = new Heartbeat({ interval: 100, timeout: 250, ping: () => "ping" }, clock, {
			sendPing,
			onTimeout,
		});
		heartbeat.start();
		clock.advance(200);
		expect(sendPing).toHaveBeenCalledTimes(2);
		clock.advance(49);
		expect(onTimeout).not.toHaveBeenCalled();
		clock.advance(1); // exactly `timeout` after the last activity, not on the next tick
		expect(onTimeout).toHaveBeenCalledTimes(1);
		clock.advance(1000);
		expect(onTimeout).toHaveBeenCalledTimes(1);
		expect(sendPing).toHaveBeenCalledTimes(2); // stopped on timeout
	});

	it("checks inactivity without an interval", () => {
		const clock = manualClock();
		const onTimeout = vi.fn();
		new Heartbeat({ interval: 0, timeout: 300, ping: undefined }, clock, { sendPing: vi.fn(), onTimeout }).start();
		clock.advance(300);
		expect(onTimeout).toHaveBeenCalledTimes(1);
	});

	it("touch() before start() or after stop() schedules nothing", () => {
		const clock = manualClock();
		const onTimeout = vi.fn();
		const heartbeat = new Heartbeat({ interval: 0, timeout: 10, ping: undefined }, clock, {
			sendPing: vi.fn(),
			onTimeout,
		});
		heartbeat.touch();
		heartbeat.start();
		heartbeat.stop();
		heartbeat.touch();
		clock.advance(1000);
		expect(onTimeout).not.toHaveBeenCalled();
	});

	it("touch() postpones the timeout; stop() halts it", () => {
		const clock = manualClock();
		const onTimeout = vi.fn();
		const heartbeat = new Heartbeat({ interval: 100, timeout: 250, ping: undefined }, clock, {
			sendPing: vi.fn(),
			onTimeout,
		});
		heartbeat.start();
		for (let i = 0; i < 10; i++) {
			clock.advance(100);
			heartbeat.touch();
		}
		heartbeat.stop();
		clock.advance(10_000);
		expect(onTimeout).not.toHaveBeenCalled();
	});

	it("sends no pings with interval 0", () => {
		const clock = manualClock();
		const sendPing = vi.fn();
		new Heartbeat({ interval: 0, timeout: 10, ping: () => "p" }, clock, { sendPing, onTimeout: vi.fn() }).start();
		clock.advance(1000);
		expect(sendPing).not.toHaveBeenCalled();
	});
});

describe("Connection", () => {
	function setup() {
		const socket = new MockWebSocket("ws://x");
		const events: ConnectionEvents = { open: vi.fn(), message: vi.fn(), error: vi.fn(), close: vi.fn() };
		const connection = new Connection(socket as unknown as WebSocket, events);
		connection.attach();
		return { socket, events, connection };
	}

	it("forwards socket events", () => {
		const { socket, events, connection } = setup();
		socket.simulateOpen();
		socket.simulateMessage("m");
		socket.simulateError();
		socket.simulateClose(1000);
		expect(events.open).toHaveBeenCalledWith(connection, expect.anything());
		expect(events.message).toHaveBeenCalled();
		expect(events.error).toHaveBeenCalled();
		expect(events.close).toHaveBeenCalledWith(connection, expect.objectContaining({ code: 1000 }));
		expect(connection.isAlive).toBe(false);
	});

	it("reports nothing after dispose()", () => {
		const { socket, events, connection } = setup();
		const handler = socket.onmessage;
		connection.dispose();
		handler?.({ data: "late" } as MessageEvent);
		expect(events.message).not.toHaveBeenCalled();
		expect(socket.closeCalls).toHaveLength(1);
		expect(socket.onclose).toBeNull();
	});

	it("close() is graceful: the close event is still reported", () => {
		const { socket, events, connection } = setup();
		connection.close(4000, "bye");
		expect(socket.closeCalls).toEqual([{ code: 4000, reason: "bye" }]);
		socket.simulateClose(4000, "bye");
		expect(events.close).toHaveBeenCalled();
	});
});

describe("HandlerSlot", () => {
	it("replaces the previous subscription", () => {
		const slot = new HandlerSlot<() => void>();
		const unsubscribeA = vi.fn();
		const a = () => {};
		const b = () => {};
		slot.set(a, () => unsubscribeA);
		slot.set(b, () => vi.fn());
		expect(unsubscribeA).toHaveBeenCalledOnce();
		expect(slot.current).toBe(b);
		slot.set(undefined, () => vi.fn());
		expect(slot.current).toBeUndefined();
	});
});
