import { afterEach, expect, inject, it } from "vitest";
import WebSocketClient, { type ClientEvents, type WebSocketClientOptions } from "../../dist/index.js";

const clients: WebSocketClient[] = [];
function create(options: WebSocketClientOptions = {}) {
	const client = new WebSocketClient(inject("wsUrl"), undefined, { backoffBase: 20, backoffJitter: 0, ...options });
	clients.push(client);
	return client;
}
const next = <K extends keyof ClientEvents>(client: WebSocketClient, type: K) =>
	new Promise<ClientEvents[K]>((resolve) => client.once(type, resolve));

afterEach(() => {
	for (const client of clients.splice(0)) client.close();
});

it("buffers, connects and round-trips JSON and binary messages", async () => {
	const client = create({ binaryType: "arraybuffer" });
	client.send({ n: 1 });
	let message = next(client, "message");
	await client.connect();
	expect((await message).data).toEqual({ n: 1 });
	message = next(client, "message");
	await client.sendAsync(new Uint8Array([1, 2, 3]));
	expect([...new Uint8Array((await message).data as ArrayBuffer)]).toEqual([1, 2, 3]);
});

it("sends binary data created in an iframe as binary", async () => {
	const frame = document.body.appendChild(document.createElement("iframe"));
	const { Uint8Array: ForeignArray, Blob: ForeignBlob } = frame.contentWindow as unknown as typeof globalThis;
	const bytes = new ForeignArray([1, 2, 3]);
	expect(bytes).not.toBeInstanceOf(Uint8Array);
	const client = create({ binaryType: "arraybuffer" });
	await client.connect();
	for (const data of [bytes, bytes.buffer, new ForeignBlob([bytes])]) {
		const message = next(client, "message");
		await client.sendAsync(data);
		expect([...new Uint8Array((await message).data as ArrayBuffer)]).toEqual([1, 2, 3]);
	}
	frame.remove();
});

it("reconnects after the connection drops and delivers what was sent meanwhile", async () => {
	const client = create();
	await client.connect();
	const closed = next(client, "close");
	client.send("drop-me");
	expect((await closed).code).toBe(1006);
	client.send({ n: 2 });
	expect((await next(client, "message")).data).toEqual({ n: 2 });
});

it("restart() reports a real CloseEvent, shutdown() closes cleanly", async () => {
	const client = create();
	await client.connect();
	const closed = next(client, "close");
	client.restart();
	expect(await closed).toBeInstanceOf(CloseEvent);
	await client.connect();
	const last = next(client, "close");
	await client.shutdown(2000);
	expect((await last).wasClean).toBe(true);
	expect(client.state).toMatchObject({ kind: "closed", reason: "client" });
});

it("rejects connect() when the server is unreachable", async () => {
	const client = new WebSocketClient(inject("deadUrl"), undefined, { shouldReconnect: false });
	await expect(client.connect()).rejects.toMatchObject({ code: "CONNECT_FAILED" });
});
