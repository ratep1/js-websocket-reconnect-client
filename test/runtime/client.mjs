// Started by run.mjs. Uses only what Node.js, Bun and Deno share, and no `WebSocketImpl`.
import WebSocketClient from "../../dist/index.js";

const url = process.argv.at(-1);
const assert = (condition, message) => {
	if (!condition) throw new Error(message);
};
const next = (client, type) => new Promise((resolve) => client.once(type, resolve));

const client = new WebSocketClient(url, undefined, { backoffBase: 20, backoffJitter: 0, binaryType: "arraybuffer" });

client.send({ n: 1 }); // buffered until open
let message = next(client, "message");
await client.connect();
assert((await message).data.n === 1, "buffered message did not round-trip");

message = next(client, "message");
await client.sendAsync(new Uint8Array([1, 2, 3]));
assert(new Uint8Array((await message).data).join() === "1,2,3", "binary message did not round-trip");

const closed = next(client, "close");
const reopened = next(client, "open");
client.send("drop-me");
assert(!(await closed).wasClean, "expected an abnormal close"); // the code differs: Deno reports 0, not 1006
client.send({ n: 2 }); // sent while offline
message = next(client, "message");
await reopened;
assert((await message).data.n === 2, "message sent while offline was not delivered after the reconnect");

client.restart();
await client.connect();
const last = next(client, "close");
await client.shutdown(2000);
assert((await last).code !== 1006, "shutdown did not close cleanly");
assert(client.state.kind === "closed" && client.state.reason === "client", "wrong final state");

const dynamic = new WebSocketClient(async () => url);
message = next(dynamic, "message");
dynamic.send({ n: 3 });
await dynamic.connect();
assert((await message).data.n === 3, "message did not round-trip with a URL function");
await dynamic.shutdown(2000);

const failing = new WebSocketClient("ws://127.0.0.1:1", undefined, { shouldReconnect: false, logger: {} });
const error = await failing.connect().catch((e) => e);
assert(error.code === "CONNECT_FAILED", `expected CONNECT_FAILED, got ${error}`);

const name = globalThis.Bun ? "Bun" : globalThis.Deno ? "Deno" : "Node.js";
console.log(`✓ ${name} (native WebSocket)`);
