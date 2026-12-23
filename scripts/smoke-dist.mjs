// Loads the built package the way consumers do (ESM import, CJS require, UMD global) and runs a
// round trip through each build. Plain Node.js without dependencies, so it also runs on Node 20.
// The package is resolved by name: inside the repo that is the package itself, elsewhere the installed one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import vm from "node:vm";

const NAME = "js-websocket-reconnect-client";
const require = createRequire(import.meta.url);
const root = dirname(require.resolve(`${NAME}/package.json`));

const STATICS = ["WebSocketClientError", "exponentialBackoff", "constantBackoff", "jsonCodec", "rawCodec"];

const esm = await import(NAME);
assert.equal(esm.default, esm.WebSocketClient, "ESM: default and named export differ");
for (const name of [...STATICS, "schemaCodec"]) {
	assert.equal(typeof esm[name], "function", `ESM: missing export ${name}`);
}

const cjs = require(NAME);
assert.equal(typeof cjs, "function", "CJS: require() must return the class");

const { unpkg, jsdelivr } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
assert.equal(unpkg, jsdelivr);
// A bare context, like a browser <script>: no module, exports or define.
const page = vm.createContext({ setTimeout, clearTimeout, setInterval, clearInterval, console });
vm.runInContext("globalThis.self = globalThis", page);
vm.runInContext(readFileSync(join(root, unpkg), "utf8"), page);
const umd = page.WebSocketClient;
assert.equal(typeof umd, "function", "UMD: global WebSocketClient is not the class");

class FakeSocket {
	readyState = 0;
	sent = [];
	constructor() {
		setTimeout(() => {
			this.readyState = 1;
			this.onopen?.({ type: "open" });
		}, 0);
	}
	send(data) {
		this.sent.push(data);
		this.onmessage?.({ type: "message", data });
	}
	close(code = 1000, reason = "") {
		this.readyState = 3;
		setTimeout(() => this.onclose?.({ type: "close", code, reason }), 0);
	}
}

for (const [format, Client] of Object.entries({ ESM: esm.default, CJS: cjs, UMD: umd })) {
	// `schemaCodec` is not a static in ESM, so bundlers can leave it out.
	for (const name of format === "ESM" ? STATICS : [...STATICS, "schemaCodec"]) {
		assert.equal(typeof Client[name], "function", `${format}: missing static ${name}`);
	}
	const client = new Client("ws://smoke.test", undefined, { WebSocketImpl: FakeSocket });
	const received = [];
	client.on("message", ({ data }) => received.push(data));
	client.send({ queued: true });
	await client.connect();
	assert.equal(JSON.stringify(received), '[{"queued":true}]', `${format}: message did not round-trip`);
	await client.shutdown();
	assert.equal(client.state.kind, "closed");
	await assert.rejects(client.sendAsync("late"), (error) => error.code === "CLOSED_BY_CLIENT");
	console.log(`✓ ${format}`);
}
