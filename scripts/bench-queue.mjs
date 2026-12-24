// What a full queue costs: memory while offline, and how long sending it blocks the event loop on
// open. `yarn build && node --expose-gc scripts/bench-queue.mjs`. The README quotes the results.
import { once } from "node:events";
import { performance } from "node:perf_hooks";
import WebSocket, { WebSocketServer } from "ws";
import WebSocketClient from "../dist/index.js";

const server = new WebSocketServer({ port: 0, host: "127.0.0.1", maxPayload: 2 ** 30 });
await once(server, "listening");
let received = 0;
server.on("connection", (socket) => socket.on("message", () => received++));
const url = `ws://127.0.0.1:${server.address().port}`;
const used = () => {
	globalThis.gc?.();
	const { heapUsed, arrayBuffers } = process.memoryUsage();
	return heapUsed + arrayBuffers;
};

const rows = [];
for (const [count, bytes] of [
	[100, 1_000],
	[100, 1_000_000],
	[10_000, 1_000],
	[100_000, 100],
]) {
	const client = new WebSocketClient(url, undefined, { WebSocketImpl: WebSocket, maxQueueSize: Infinity });
	await new Promise((resolve) => setTimeout(resolve, 200)); // let the previous run be collected
	const before = used();
	const data = new Uint8Array(bytes);
	for (let i = 0; i < count; i++) client.send(data);
	const retained = used() - before;
	received = 0;
	let started = 0;
	client.on("statechange", ({ next }) => {
		if (next.kind === "open") started = performance.now();
	});
	const blocked = new Promise((resolve) => client.on("open", () => resolve(performance.now() - started)));
	await client.connect();
	const sync = await blocked;
	const buffered = client.getBufferedAmount();
	while (received < count) await new Promise((resolve) => setTimeout(resolve, 1));
	const total = performance.now() - started;
	rows.push({
		messages: count,
		"bytes each": bytes,
		"queued (MB)": +(retained / 1e6).toFixed(1),
		"event loop blocked (ms)": +sync.toFixed(1),
		"bufferedAmount after (MB)": +(buffered / 1e6).toFixed(1),
		"all received (ms)": +total.toFixed(1),
	});
	await client.shutdown();
}
console.table(rows);
server.close();
