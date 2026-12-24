// A real `ws` server that misbehaves at random: slow handshakes, refused upgrades, sockets killed or
// closed with odd codes. The client must keep recovering, never reorder or repeat a message, and
// deliver everything it buffered while the server was away.
import * as http from "node:http";
import type { AddressInfo, Socket } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import WebSocketClient from "../index.ts";

const silent = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Small seeded generator (mulberry32), so a failing run can be repeated with CHAOS_SEED. */
function seeded(seed: number) {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const seed = Number(process.env.CHAOS_SEED ?? Date.now() % 1_000_000);

// The seed is not part of the name: Stryker would take it for a new test in every run.
it("recovers from a chaotic server", async ({ onTestFailed }) => {
	onTestFailed(() => console.error(`Repeat with CHAOS_SEED=${seed}`));
	const random = seeded(seed);
	let mode: "chaos" | "down" | "healthy" = "chaos";
	const isDown = () => mode === "down";
	let refusedWhileDown = 0;
	const received: number[] = [];
	const wss = new WebSocketServer({ noServer: true });
	const server = http.createServer();
	server.on("upgrade", async (request, socket: Socket, head) => {
		socket.on("error", () => {});
		if (isDown()) refusedWhileDown++;
		if (isDown() || (mode === "chaos" && random() < 0.25)) {
			socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
			return;
		}
		if (mode === "chaos") await sleep(random() * 20);
		// The server may have gone down during the handshake.
		if (socket.destroyed || isDown()) return void socket.destroy();
		wss.handleUpgrade(request, socket, head, (ws) => {
			ws.on("message", (data) => received.push(Number(data)));
			if (mode !== "chaos") return;
			const kind = random();
			setTimeout(() => {
				if (kind < 0.4) ws.terminate();
				else if (kind < 0.7) ws.close(1011, "overloaded");
				else ws.close(4000 + Math.floor(random() * 999));
			}, random() * 40);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

	const client = new WebSocketClient<unknown, string>(
		`ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
		undefined,
		{
			WebSocketImpl: WebSocket,
			logger: silent,
			backoffBase: 2,
			backoffMax: 15,
			backoffJitter: 5,
			reconnectRetryMaxNumber: 0,
			maxQueueSize: 10_000,
		},
	);
	let opens = 0;
	client.on("open", () => opens++);
	try {
		void client.connect();
		let id = 0;
		for (let i = 0; i < 200; i++) {
			expect(client.send(String(++id))).toBe(true);
			if (random() < 0.05) client.restart();
			await sleep(random() * 10);
		}
		expect(opens, "the chaos phase should have reconnected repeatedly").toBeGreaterThan(3);

		// Server gone: everything sent from now on is buffered.
		mode = "down";
		for (const ws of wss.clients) ws.terminate();
		// Not just "disconnected": a handshake accepted right before could still complete, and messages
		// flushed into that dying socket are lost in flight, not buffered.
		await vi.waitFor(() => expect(refusedWhileDown).toBeGreaterThan(0));
		const buffered = Array.from({ length: 50 }, () => ++id);
		for (const n of buffered) expect(client.send(String(n))).toBe(true);
		await sleep(50);

		mode = "healthy";
		await vi.waitFor(() => expect(received).toContain(id), { timeout: 5000 });
		expect(received.filter((n) => n >= (buffered[0] as number))).toEqual(buffered);
		// Messages in flight when a socket dies can be lost, but never repeated or reordered.
		const inOrder = [...new Set(received)].sort((a, b) => a - b);
		expect(received).toEqual(inOrder);
	} finally {
		await client.shutdown(1000);
		for (const ws of wss.clients) ws.terminate();
		await new Promise((resolve) => server.close(resolve));
	}
}, 20_000);
