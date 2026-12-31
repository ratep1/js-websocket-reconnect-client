// Real `ws` sockets against a local server: covers what the mock cannot (EventEmitter error
// semantics, the package's own types).
import { type AddressInfo, createServer, type Socket } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import WebSocketClient, { type WebSocketConstructor } from "../index.ts";

const silentLogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

// Type-level check: the `ws` class is accepted without a cast.
const wsImpl: WebSocketConstructor = WebSocket;

let server: WebSocketServer;
let url: string;

beforeEach(async () => {
	server = new WebSocketServer({ port: 0 });
	await new Promise<void>((resolve) => server.once("listening", () => resolve()));
	url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
	server.on("connection", (socket) => socket.on("message", (data) => socket.send(data.toString())));
});

afterEach(async () => {
	for (const client of server.clients) client.terminate();
	await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("with the ws package", () => {
	it("connects, sends and receives", async () => {
		const client = new WebSocketClient<{ n: number }, { n: number }>(url, undefined, {
			WebSocketImpl: wsImpl,
			logger: silentLogger,
		});
		const received = new Promise((resolve) => client.once("message", ({ data }) => resolve(data)));
		await client.connect();
		client.send({ n: 1 });
		await expect(received).resolves.toEqual({ n: 1 });
		await client.shutdown(1000);
	});

	it("asks a URL function for a new URL when it reconnects", async () => {
		const seen: Array<string | undefined> = [];
		server.on("connection", (socket, request) => {
			seen.push(request.url);
			if (seen.length === 1) socket.terminate();
		});
		let token = 0;
		const client = new WebSocketClient(async () => `${url}/?token=${++token}`, undefined, {
			WebSocketImpl: wsImpl,
			logger: silentLogger,
			backoffBase: 10,
			backoffJitter: 0,
		});
		const dropped = new Promise((resolve) => client.once("close", resolve));
		await client.connect();
		await dropped;
		await client.connect();
		expect(seen).toEqual(["/?token=1", "/?token=2"]);
		expect(client.getUrl()).toBe(`${url}/?token=2`);
		await client.shutdown(1000);
	});

	it("connectTimeout gives up on a server that never answers the handshake", async () => {
		// Accepts the TCP connection and then stays silent.
		const sockets = new Set<Socket>();
		const silent = createServer((socket) => sockets.add(socket.on("error", () => {})));
		await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
		const uncaught: unknown[] = [];
		const onUncaught = (error: unknown) => uncaught.push(error);
		process.on("uncaughtException", onUncaught);
		try {
			const urls = [`ws://127.0.0.1:${(silent.address() as AddressInfo).port}`, url];
			const client = new WebSocketClient(() => urls.shift() as string, undefined, {
				WebSocketImpl: wsImpl,
				logger: silentLogger,
				connectTimeout: 200,
				backoffBase: 10,
				backoffJitter: 0,
			});
			const opened = new Promise((resolve) => client.once("open", resolve));
			await expect(client.connect()).rejects.toMatchObject({ code: "CONNECT_FAILED" });
			await opened;
			expect(client.getUrl()).toBe(`${url}/`);
			expect(uncaught).toEqual([]);
			await client.shutdown(1000);
		} finally {
			process.off("uncaughtException", onUncaught);
			for (const socket of sockets) socket.destroy();
			await new Promise((resolve) => silent.close(resolve));
		}
	});

	it("does not crash when a still-connecting socket is replaced (restart before the handshake)", async () => {
		const uncaught: unknown[] = [];
		const onUncaught = (error: unknown) => uncaught.push(error);
		process.on("uncaughtException", onUncaught);
		try {
			const client = new WebSocketClient(url, undefined, { WebSocketImpl: WebSocket, logger: silentLogger });
			void client.connect();
			client.restart(); // the first socket is disposed while CONNECTING; ws emits `error` on next tick
			await client.connect();
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(uncaught).toEqual([]);
			await client.shutdown(1000);
		} finally {
			process.off("uncaughtException", onUncaught);
		}
	});

	it("does not crash on close() then connect() in the same tick", async () => {
		const uncaught: unknown[] = [];
		const onUncaught = (error: unknown) => uncaught.push(error);
		process.on("uncaughtException", onUncaught);
		try {
			const client = new WebSocketClient(url, undefined, { WebSocketImpl: WebSocket, logger: silentLogger });
			void client.connect();
			client.close();
			await client.connect();
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(uncaught).toEqual([]);
			await client.shutdown(1000);
		} finally {
			process.off("uncaughtException", onUncaught);
		}
	});
});
