// Runs the built package against a real server in another runtime, using that runtime's own
// global WebSocket: `yarn test:runtime [node|bun|deno]`. The server always runs in Node.js.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

const runtime = process.argv[2] ?? "node";
const script = fileURLToPath(new URL("./client.mjs", import.meta.url));
const commands = {
	node: [process.execPath, script],
	bun: ["bun", "run", script],
	deno: ["deno", "run", "--allow-net", "--allow-read", "--allow-env", script],
};
const command = commands[runtime];
if (!command) throw new Error(`Unknown runtime "${runtime}", expected ${Object.keys(commands).join(", ")}`);

const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
await new Promise((resolve) => server.once("listening", resolve));
server.on("connection", (socket) => {
	socket.on("message", (data, isBinary) => {
		if (!isBinary && data.toString() === "drop-me") socket.terminate();
		else socket.send(data, { binary: isBinary });
	});
});

const [bin, ...args] = command;
const child = spawn(bin, [...args, `ws://127.0.0.1:${server.address().port}`], { stdio: "inherit", timeout: 30_000 });
const code = await new Promise((resolve, reject) => {
	child.once("error", reject);
	child.once("exit", resolve);
});
for (const client of server.clients) client.terminate();
server.close();
process.exitCode = code === 0 ? 0 : 1;
