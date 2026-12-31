import WebSocketClient, { constantBackoff, WebSocketClientError } from "../src/index.ts";

const ECHO_URL = "wss://echo.websocket.events";

// Example 1: Basic usage
const basic = new WebSocketClient(ECHO_URL);

basic.addOnOpenHandler(() => {
	console.log("✅ connected");
	basic.send({ message: "Hello from TypeScript!" }); // objects are JSON-encoded
	basic.send("plain text"); // strings are sent as-is
});
basic.addOnMessageHandler((message) => console.log("📥", message));
basic.addOnCloseHandler((event) => console.log("❌ closed", event.code, event.reason));
basic.addOnErrorHandler((event) => console.error("⚠️ error", event));

// connect() returns a promise; it rejects if this attempt fails (reconnects continue in the background)
basic.connect().catch((error) => console.warn("first attempt failed:", error.message));

// Example 2: Backoff, buffering, heartbeat
const advanced = new WebSocketClient(ECHO_URL, undefined, {
	backoffBase: 500, // 500ms, 1s, 2s, 4s, ... capped at backoffMax
	backoffMax: 10_000,
	backoffJitter: 250,
	reconnectRetryMaxNumber: 0, // never give up
	maxQueueSize: 50, // messages sent while offline are delivered after reconnect
	connectTimeout: 10_000, // an attempt that takes longer has failed
	heartbeatInterval: 5_000,
	heartbeatTimeout: 15_000, // reconnect if nothing is received for 15s
	pingMessage: () => JSON.stringify({ type: "ping", at: Date.now() }),
	reconnectPolicy: (event) => event.code < 4000, // 4xxx = app-level "go away"
	debug: true,
});

advanced.on("reconnectfailed", ({ attempts }) => console.error(`gave up after ${attempts} attempts`));

// Buffered until the socket opens
advanced.send({ type: "hello" });
advanced
	.sendAsync({ type: "important" }, 5_000)
	.then(() => console.log("📤 important message handed to the socket"))
	.catch((error) => console.error("not sent:", error.message));

void advanced.connect();

// Example 3: Node.js (no global WebSocket before Node 22) — inject an implementation:
//
//   import WS from "ws";
//   const nodeClient = new WebSocketClient("ws://localhost:8080", undefined, { WebSocketImpl: WS });

// Example 4: State machine, typed messages, strategies, typed errors
type ServerMessage = { type: "echo"; text: string };
type ClientMessage = { type: "say"; text: string };

const typed = new WebSocketClient<ServerMessage, ClientMessage>(ECHO_URL, undefined, {
	backoff: constantBackoff(2_000, { maxAttempts: 5 }),
	reconnectPolicy: (event, attempt) => event.code !== 4001 && attempt <= 5,
});

typed.on("statechange", ({ next }) => console.log("state:", next.kind));
const offMessage = typed.on("message", ({ data }) => console.log("echo:", data.text));
typed.on("reconnecting", ({ attempt, delay }) => console.log(`retry #${attempt} in ${delay}ms`));

const controller = new AbortController();
setTimeout(() => controller.abort(), 3_000);
typed
	.sendAsync({ type: "say", text: "hi" }, { signal: controller.signal })
	.catch((error) => error instanceof WebSocketClientError && console.warn("not sent:", error.code));
void typed.connect();

// Cleanup
setTimeout(async () => {
	basic.close();
	offMessage();
	typed.close();
	await advanced.shutdown();
	console.log("✨ done");
}, 10_000);
