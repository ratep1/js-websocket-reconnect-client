// Property-based tests: random sequences of calls, socket events and time, with invariants checked
// after every step. A failure prints a minimal sequence and a seed to replay it with.
import * as fc from "fast-check";
import WebSocketClient, { constantBackoff, exponentialBackoff } from "../index.ts";
import { MockWebSocket } from "./helpers/MockWebSocket.ts";

const RUNS = 3000;

beforeEach(() => {
	vi.useFakeTimers();
	MockWebSocket.reset();
});
afterEach(() => {
	vi.useRealTimers();
});

const clientCall = fc.constantFrom("connect", "close", "restart", "shutdown", "send", "sendAsync");
const socketEvent = fc.constantFrom("open", "message", "drop", "fail", "closing");
const step = fc.oneof(
	{ weight: 4, arbitrary: fc.record({ type: fc.constant("call" as const), call: clientCall }) },
	{ weight: 5, arbitrary: fc.record({ type: fc.constant("socket" as const), event: socketEvent, index: fc.nat(3) }) },
	{ weight: 2, arbitrary: fc.record({ type: fc.constant("wait" as const), ms: fc.integer({ min: 0, max: 400 }) }) },
	// The next event of this type, or the next run of this hook, calls back into the client.
	{
		weight: 2,
		arbitrary: fc.record({
			type: fc.constant("react" as const),
			on: fc.constantFrom(
				"open",
				"close",
				"statechange",
				"reconnecting",
				"policy",
				"backoff",
				"encode",
				"write",
				"log",
				"url",
			),
			call: clientCall,
		}),
	},
);
type Call = "connect" | "close" | "restart" | "shutdown" | "send" | "sendAsync";

describe("client under random sequences of events", () => {
	it("keeps its invariants", async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.array(step, { maxLength: 40 }),
				fc.record({
					maxAttempts: fc.nat(4),
					heartbeat: fc.boolean(),
					resetBackoffAfter: fc.constantFrom(0, 50),
					/** The implementation calls `onclose` from inside `close()`. */
					closesAtOnce: fc.boolean(),
					/** Every n-th write leaves the socket CLOSING, which then ignores messages silently. */
					failingWrite: fc.constantFrom(0, 1, 3),
					url: fc.constantFrom("string", "function", "promise", "slow promise"),
					/** Every n-th call of the URL function fails. */
					failingUrl: fc.constantFrom(0, 2, 3),
					/** 10 ends before the slow URL function does, 50 after it. */
					connectTimeout: fc.constantFrom(0, 10, 50),
				}),
				async (steps, config) => {
					MockWebSocket.reset();
					vi.clearAllTimers();
					const wire: number[] = [];
					let { failingWrite } = config;
					class LoggedSocket extends MockWebSocket {
						override send(data: unknown) {
							if (this.readyState !== MockWebSocket.OPEN) return;
							super.send(data);
							if (data === "ping") return;
							wire.push(Number(data));
							if (failingWrite && this.sent.length % failingWrite === 0) {
								this.readyState = MockWebSocket.CLOSING;
							}
							react("write");
						}
						override close(code?: number, reason?: string) {
							const wasClosed = this.readyState === MockWebSocket.CLOSED;
							super.close(code, reason);
							if (config.closesAtOnce && !wasClosed) this.simulateClose(code ?? 1000, reason);
						}
					}
					const reactions: Array<{ on: string; call: Call }> = [];
					const react = (type: string) => {
						const index = reactions.findIndex((reaction) => reaction.on === type);
						if (index >= 0) call((reactions.splice(index, 1)[0] as { call: Call }).call);
					};
					const log = () => react("log");
					const backoff = exponentialBackoff({ base: 10, max: 80, jitter: 0, maxAttempts: config.maxAttempts });
					let urlCalls = 0;
					let { failingUrl } = config;
					let urlDelay = 20;
					const getUrl = () => {
						const n = ++urlCalls;
						react("url");
						if (failingUrl && n % failingUrl === 0) throw new Error("no token");
						return `ws://property.test/${n}`;
					};
					const url = {
						string: "ws://property.test",
						function: getUrl,
						promise: async () => getUrl(),
						"slow promise": async () => {
							await new Promise((resolve) => setTimeout(resolve, urlDelay));
							return getUrl();
						},
					}[config.url];
					const client = new WebSocketClient<unknown, { id: number }>(url, undefined, {
						WebSocketImpl: LoggedSocket,
						logger: { debug: log, warn: log, error: log },
						debug: true,
						backoff: {
							delay(attempt) {
								react("backoff");
								return backoff.delay(attempt);
							},
						},
						reconnectPolicy: () => {
							react("policy");
							return true;
						},
						codec: {
							encode(data) {
								react("encode");
								// Messages go out in the order their encoding finished: one sent from here is first.
								data.id = nextId++;
								return String(data.id);
							},
							decode: (data) => data,
						},
						resetBackoffAfter: config.resetBackoffAfter,
						connectTimeout: config.connectTimeout,
						...(config.heartbeat ? { heartbeatInterval: 30, heartbeatTimeout: 100, pingMessage: "ping" } : {}),
					});

					let nextId = 1;
					let accepted: number[] = []; // send() returned true and the client has not dropped its queue since
					let unsettled = 0;
					const track = (promise: Promise<unknown>) => {
						unsettled++;
						const done = () => {
							unsettled--;
						};
						promise.then(done, done);
					};
					const call = (name: Call) => {
						if (name === "connect") track(client.connect());
						else if (name === "shutdown") track(client.shutdown(100));
						else if (name === "sendAsync") track(client.sendAsync({ id: 0 }, { timeout: 50 }));
						else if (name === "send") {
							const message = { id: 0 };
							if (client.send(message)) accepted.push(message.id);
						} else client[name]();
					};

					// Leaving for `closing` / `closed` drops the queue; what was written stays accepted.
					client.on("statechange", ({ next }) => {
						if (next.kind === "closing" || next.kind === "closed") {
							accepted = accepted.filter((id) => wire.includes(id));
						}
					});
					// Listeners must not throw (the emitter only logs it), so violations are collected.
					const violations: string[] = [];
					client.on("open", () => {
						if (client.state.kind !== "open") violations.push(`"open" emitted while ${client.state.kind}`);
					});
					for (const type of ["open", "close", "statechange", "reconnecting"] as const) {
						client.on(type, () => react(type));
					}

					// Every attempt ends in exactly one `close`.
					let attempts = 0;
					let attemptStarted = 0;
					let closes = 0;
					client.on("statechange", ({ next }) => {
						if (next.kind !== "connecting") return;
						attempts++;
						attemptStarted = Date.now();
					});
					client.on("close", () => {
						closes++;
					});
					// In order: earlier attempts have reported their `close` before a later one reports anything.
					client.on("open", () => {
						if (closes !== attempts - 1) violations.push(`"open" with ${closes} closes, ${attempts} attempts`);
					});
					client.on("reconnecting", () => {
						if (closes !== attempts) violations.push(`"reconnecting" with ${closes} closes, ${attempts} attempts`);
					});

					// Registered last, after the listeners that change the state.
					let seen = client.state;
					client.on("statechange", ({ prev, next }) => {
						if (JSON.stringify(prev) !== JSON.stringify(seen)) violations.push(`${seen.kind}, then from ${prev.kind}`);
						seen = next;
					});

					const check = () => {
						expect(seen, "the last statechange is the current state").toEqual(client.state);
						expect(violations).toEqual([]);
						const live = MockWebSocket.instances.filter((ws) => ws.readyState <= MockWebSocket.OPEN);
						expect(live.length, "more than one live socket").toBeLessThanOrEqual(1);
						const { kind } = client.state;
						if (live.length === 1) expect(["connecting", "open"]).toContain(kind);
						if (kind === "connecting" && (config.url === "string" || live.length)) {
							expect(live).toEqual([client.webSocket]);
						}
						if (kind === "connecting" && config.connectTimeout) {
							expect(Date.now() - attemptStarted, "attempt over its limit").toBeLessThan(config.connectTimeout);
						}
						const running = ["connecting", "open", "closing"].includes(kind) ? 1 : 0;
						expect(closes, "one close per attempt").toBe(attempts - running);
						if (kind === "closed" || kind === "closing") expect(client.getQueueSize()).toBe(0);
						// The timer of the slow URL function is not the client's.
						if (kind === "closed" && config.url !== "slow promise") {
							expect(vi.getTimerCount(), "timer left after closed").toBe(0);
						}
						expect(client.isConnected()).toBe(kind === "open");
						expect(
							wire.every((id, i) => i === 0 || id > (wire[i - 1] as number)),
							`sent out of order or twice: ${wire}`,
						).toBe(true);
					};

					for (const current of steps) {
						if (current.type === "call") call(current.call);
						else if (current.type === "wait") await vi.advanceTimersByTimeAsync(current.ms);
						else if (current.type === "react") reactions.push(current);
						else {
							// Any recent socket, so late events from replaced ones are covered too.
							const ws = MockWebSocket.instances.at(-1 - current.index);
							if (!ws || ws.readyState === MockWebSocket.CLOSED) continue;
							if (current.event === "open" && ws.readyState === MockWebSocket.CONNECTING) ws.simulateOpen();
							if (current.event === "message" && ws.readyState === MockWebSocket.OPEN) ws.simulateMessage("1");
							if (current.event === "closing" && ws.readyState === MockWebSocket.OPEN) {
								ws.readyState = MockWebSocket.CLOSING;
							}
							if (current.event === "drop") ws.simulateClose(1006);
							if (current.event === "fail") ws.simulateFailure();
						}
						check();
					}

					// Recovery: whatever happened, the client can connect again and delivers what it accepted.
					reactions.length = 0;
					failingWrite = 0;
					failingUrl = 0;
					urlDelay = 0;
					for (let i = 0; i < 20 && client.state.kind !== "open"; i++) {
						track(client.connect());
						await vi.advanceTimersByTimeAsync(5); // less than any `connectTimeout`
						const ws = MockWebSocket.instances.at(-1); // none while the first URL is pending
						if (ws?.readyState === MockWebSocket.CONNECTING) ws.simulateOpen();
					}
					if (MockWebSocket.last.readyState === MockWebSocket.CLOSING) {
						MockWebSocket.last.simulateClose();
						client.restart();
						await vi.advanceTimersByTimeAsync(5);
						MockWebSocket.last.simulateOpen();
					}
					expect(client.state.kind).toBe("open");
					expect(accepted.filter((id) => !wire.includes(id))).toEqual([]);
					check();

					client.close();
					MockWebSocket.last.simulateClose(1000);
					await vi.advanceTimersByTimeAsync(0);
					check();
					expect(unsettled, "promises that never settled").toBe(0);
				},
			),
			{ numRuns: RUNS },
		);
	}, 60_000);
});

describe("backoff strategies", () => {
	const random = fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true });

	it("exponential: stays in [base, max + jitter], never shrinks, and honours maxAttempts", async () => {
		await fc.assert(
			fc.property(
				fc.nat(10_000),
				fc.nat(100_000),
				fc.nat(1000),
				fc.integer({ min: 1, max: 50 }),
				fc.integer({ min: 1, max: 2000 }),
				random,
				(base, extra, jitter, maxAttempts, attempt, r) => {
					const max = base + extra;
					const delay = exponentialBackoff({ base, max, jitter, maxAttempts, random: () => r }).delay(attempt);
					if (attempt > maxAttempts) {
						expect(delay).toBeNull();
						return;
					}
					expect(delay).toBeGreaterThanOrEqual(base);
					expect(delay).toBeLessThanOrEqual(max + jitter);
					const next = exponentialBackoff({ base, max, jitter, maxAttempts: 0, random: () => r }).delay(attempt + 1);
					expect(next).toBeGreaterThanOrEqual(delay as number);
				},
			),
		);
	});

	it("constant: stays in [delay, delay + jitter]", async () => {
		await fc.assert(
			fc.property(
				fc.nat(100_000),
				fc.nat(1000),
				fc.integer({ min: 1, max: 10_000 }),
				random,
				(ms, jitter, attempt, r) => {
					const delay = constantBackoff(ms, { jitter, maxAttempts: 0, random: () => r }).delay(attempt);
					expect(delay).toBeGreaterThanOrEqual(ms);
					expect(delay).toBeLessThanOrEqual(ms + jitter);
				},
			),
		);
	});
});
