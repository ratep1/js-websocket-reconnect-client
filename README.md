# WebSocket Client with Automatic Reconnect

[![npm version](https://img.shields.io/npm/v/js-websocket-reconnect-client.svg)](https://www.npmjs.com/package/js-websocket-reconnect-client)
[![CI/CD](https://github.com/ratep1/js-websocket-reconnect-client/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ratep1/js-websocket-reconnect-client/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/ratep1/js-websocket-reconnect-client/branch/main/graph/badge.svg)](https://codecov.io/gh/ratep1/js-websocket-reconnect-client)

A small (~6.5 kB compressed), dependency-free TypeScript wrapper around the standard `WebSocket` that keeps the connection alive.

## ✨ Features

- 🔄 **Automatic reconnect** with exponential backoff, jitter, a retry limit and a "gave up" callback
- 📬 **Message buffering**: messages sent while disconnected are delivered, in order, after (re)connecting
- ✅ **`sendAsync()`**: a promise that resolves once the message is handed to the socket
- 💓 **Heartbeat**: optional ping messages and reconnect on inactivity
- 🧩 **Any WebSocket implementation**: the browser global, or injected (`ws`, `isomorphic-ws`) for Node.js
- 🧭 **Explicit state machine** with `statechange` events, typed messages, typed errors and `AbortSignal` support
- 📦 **ESM, CJS and UMD** builds with correct typings for both `import` and `require`

## 📦 Installation

```bash
yarn add js-websocket-reconnect-client
# or
npm install js-websocket-reconnect-client
```

## 🚀 Quick Start

```typescript
import WebSocketClient from "js-websocket-reconnect-client";

type ServerMessage = { type: "chat"; text: string };
type ClientMessage = { type: "say"; text: string };

const client = new WebSocketClient<ServerMessage, ClientMessage>("wss://example.com/socket");

client.on("open", () => console.log("connected"));
client.on("message", ({ data }) => console.log(data.text)); // typed
client.on("close", (event) => console.log("closed", event.code));
client.on("reconnecting", ({ attempt, delay }) => console.log(`retry #${attempt} in ${delay}ms`));

await client.connect(); // rejects if this first attempt fails (reconnects still continue)
client.send({ type: "say", text: "Hello!" }); // buffered while offline, JSON-encoded
```

### Node.js

The package supports Node.js 20+. Node.js only has a global `WebSocket` from version 22; on Node 20, or to use a specific implementation, pass it in:

```typescript
import WebSocket from "ws";
import WebSocketClient from "js-websocket-reconnect-client";

const client = new WebSocketClient("ws://localhost:8080", undefined, { WebSocketImpl: WebSocket });
```

CommonJS returns the class itself: `const WebSocketClient = require("js-websocket-reconnect-client")`. The helpers are statics on it (`WebSocketClient.jsonCodec()`, `WebSocketClient.exponentialBackoff()`, `WebSocketClient.WebSocketClientError`). Types are available as `WebSocketClient.WebSocketClientOptions` and so on.

## 🤔 Is it for you?

It fits when you want to know and control what the connection does: why it stopped, whether a message left, what an incoming message contains. If you want a drop-in replacement for `WebSocket`, take [`partysocket`](https://www.npmjs.com/package/partysocket).

| | This package | [`reconnecting-websocket`](https://www.npmjs.com/package/reconnecting-websocket) 4.4.0 | `partysocket/ws` 1.3.0 |
|---|---|---|---|
| Same interface as `WebSocket` | – | ✔ | ✔ |
| Reconnect delay | 1 s, doubling to 30 s, random part in every delay | random start of 1–5 s, × 1.3 up to 10 s | 3 s, × 1.3 up to 10 s, no random part |
| Attempts by default | 10, then `reconnectfailed` | unlimited | unlimited |
| Decide per close event whether to reconnect | ✔ | – | ✔ |
| Buffering while offline | ✔ (100 messages by default) | ✔ (unlimited by default) | ✔ (unlimited by default) |
| Promise for connecting and for sending | ✔ | – | – |
| Heartbeat | ✔ | – | – |
| Typed messages, optional schema validation | ✔ | – | – |
| Connection timeout | ✔ (`connectTimeout`, off by default) | ✔ (4 s) | ✔ (4 s) |
| URL from a function | ✔ | ✔ | ✔ |
| React hook | – | – | ✔ (`partysocket/react`) |
| Size (minified, brotli) | 6.5 kB | 2.7 kB | 2.4 kB |
| Last release | 2026 | 2020 | 2026 |

Compared in December 2026 from the published code of each package. Moving from one of them? See the [migration guide](docs/MIGRATING.md).

## 🧭 How it works

The client is an explicit state machine. `client.state` and the `statechange` event expose it:

```
idle / waiting / closing / closed ──connect()──▶ connecting ──opened──▶ open
any ──restart()──▶ connecting
connecting / open ──connection lost, timeout──▶ waiting (backoff) ──timer──▶ connecting
connecting / open ──lost, but no more attempts / policy says no──▶ closed { reason: "exhausted" | "policy" }
any ──a new socket cannot be created──▶ closed { reason: "fatal" }

connecting / open ──close()──▶ closing ──▶ closed { reason: "client" }
idle / waiting / connecting (URL function pending) ──close()──▶ closed { reason: "client" }
```

Each state owns exactly the resources that exist in it: a socket in `connecting`, `open` and `closing`, a timer in `waiting` and, with `connectTimeout`, in `connecting`. (While a [URL function](#a-new-url-for-every-attempt) is pending, `connecting` has no socket yet.) When the state is left, they are released. This makes leaked timers and events from replaced sockets impossible by construction.

A `reconnectPolicy` or `backoff` that throws, or a `delay()` that returns neither `null` nor a number >= 0, also ends in `closed` with the reason `fatal`.

What happens to pending work:

| While | Buffered messages and `sendAsync()` | `connect()` promise | `close` event |
|---|---|---|---|
| connection lost, retry scheduled | kept, sent after the reconnect (each `sendAsync()` still has its timeout) | rejects with `CONNECT_FAILED` if it was still connecting | the real one, then `reconnecting` |
| `connectTimeout` runs out | kept, as above | rejects with `CONNECT_FAILED` | synthetic (1006, "Connect timeout"), then `reconnecting` |
| `close()` while connecting or open | dropped, `CLOSED_BY_CLIENT` | rejects with `CLOSED_BY_CLIENT` | the real one, once the socket has closed |
| `close()` while a URL function is pending | dropped, `CLOSED_BY_CLIENT` | rejects with `CLOSED_BY_CLIENT` | synthetic, at once, with the code and reason given to `close()` |
| `close()` during a retry delay | dropped, `CLOSED_BY_CLIENT` | – | none: it was already reported when the connection was lost |
| `restart()` | kept | keeps waiting for the new socket | synthetic (1000, "Client restart") |
| reconnecting stops (`exhausted`, `policy`, `fatal`) | dropped, rejected with `state.error` | rejects | the real one, then `reconnectfailed` if exhausted |
| `signal` of `sendAsync()` aborted | that message is removed, `ABORTED` | – | – |
| `signal` of `connect()` aborted | – | rejects with `ABORTED`; the attempt itself continues | – |
| `shutdown(timeout)` runs out | already dropped by the close | – | still follows; until then the state is `closing` |

Your code may call the client from anywhere: a listener, `reconnectPolicy`, `backoff`, a codec, `toJSON()`, a logger. The latest call wins. For example, `close()` inside `reconnectPolicy` stops the client whatever the policy returns, and a message whose encoding closes the client is dropped, even if the client connects again right away.

The pieces are small and replaceable:

| Concern | Default | Replace with |
|---|---|---|
| Reconnect delay | `exponentialBackoff()` | `backoff: constantBackoff(2000)` or any `{ delay(attempt) => ms \| null }` |
| Whether to reconnect | always | `reconnectPolicy: (event, attempt) => boolean` |
| Message format | `jsonCodec()` | `schemaCodec(schema)`, `rawCodec()` or any `{ encode, decode }` |
| Timers | global timers | `clock` (for tests or special runtimes) |
| WebSocket | global `WebSocket` | `WebSocketImpl` |

## 🔧 Configuration

```text
new WebSocketClient<In, Out>(url: string | (() => string | PromiseLike<string>), protocols?: string | string[], options?: WebSocketClientOptions<In, Out>)
```

| Option | Default | Description |
|---|---|---|
| `shouldReconnect` | `true` | Reconnect automatically when the connection is lost. |
| `backoff` | `exponentialBackoff(...)` | Reconnect delay strategy: `delay(attempt)` returns ms, or `null` to give up. |
| `reconnectPolicy` | – | `(event, attempt) => boolean`. Return `false` to stop reconnecting, e.g. `(e) => e.code < 4000`. |
| `codec` | `jsonCodec()` | `{ encode(data): string \| binary, decode(raw): In }`. See [Message validation](#message-validation). |
| `backoffBase` / `backoffMax` / `backoffJitter` / `reconnectRetryMaxNumber` | `1000` / `30000` / `300` / `10` | Shorthands for the default `exponentialBackoff`. The jitter is added after `backoffMax`, so the longest delay is `backoffMax + backoffJitter`. A `backoffBase` above 30000 raises the default `backoffMax` to the same value. `0` attempts means unlimited. Ignored when `backoff` is set. |
| `parsedMessage` | `true` | Shorthand: `false` selects `rawCodec()`. |
| `maxQueueSize` | `100` | Messages buffered while disconnected; `0` disables buffering (sending while connected still works). |
| `connectTimeout` | `0` | An attempt that is not open after this many ms has failed, and the next one follows after the backoff. Includes the time a [URL function](#a-new-url-for-every-attempt) takes. `0`: no limit, except the one the browser or `WebSocketImpl` has. |
| `resetBackoffAfter` | `5000` | ms a connection must stay open before the attempt counter resets. A quick accept-then-drop keeps backing off. `0` resets on every open. |
| `heartbeatInterval` / `heartbeatTimeout` | `0` / `0` | Send `pingMessage` every `heartbeatInterval` ms; reconnect when nothing was received for `heartbeatTimeout` ms. Independent of each other. |
| `pingMessage` | – | `string` or `() => string` sent every `heartbeatInterval` ms. |
| `errorPolicy` | `"notify"` | `"close"` also closes the socket on `error` (reconnect still applies). |
| `binaryType` | – | Applied to every new socket: `"blob"` or `"arraybuffer"`, or whatever a given `WebSocketImpl` supports. |
| `WebSocketImpl` | global `WebSocket` | WebSocket constructor, e.g. from `ws`. Any class matching `WebSocketLike` works without a cast. `client.webSocket` is then an instance of it, and has only the members that class has. |
| `clock` | global timers | `{ now, setTimeout, clearTimeout, setInterval, clearInterval, monotonic? }`. `now()` is the wall clock, for `state.until`. `monotonic()` measures how long a connection was open (`resetBackoffAfter`), so correcting the system clock does not affect the backoff; `now()` is used without it. |
| `logger` / `debug` | `console` / `false` | Warnings and errors, plus state changes through `logger.debug` when `debug` is on (Chrome shows `console.debug` only at the "Verbose" level). An exception from the logger is ignored. |
| `reconnectRetryTimeout` | – | **Deprecated** alias for `backoffBase`; `0` disables reconnecting. |

Options are checked in the constructor, which throws a `WebSocketClientError` with the code `INVALID_OPTIONS` for a wrong type or range, for example `heartbeatInterval must be a number from 0 to 2147483647, got "5000"`. Convert values from environment variables first, but keep unset ones `undefined`: `Number(undefined)` is `NaN`, which is rejected. `exponentialBackoff()` and `constantBackoff()` check their arguments the same way. `undefined` means the default.

### A new URL for every attempt

Pass a function when the URL must not be reused, for example because it contains a token that expires. It is called before every attempt, also when reconnecting, and may be asynchronous:

```typescript
import { WebSocketClient } from "js-websocket-reconnect-client";

const client = new WebSocketClient(async () => {
	const response = await fetch("/api/socket-token", { signal: AbortSignal.timeout(5000) });
	if (response.status === 401) client.close(); // signed out: do not try again
	if (!response.ok) throw new Error(`No token: ${response.status}`);
	return `wss://example.com/socket?token=${encodeURIComponent(await response.text())}`;
});
```

- If the function throws or rejects, the attempt has failed: `connect()` rejects with `CONNECT_FAILED`, listeners get a synthetic `close` (code 1006), and the next attempt follows after the backoff.
- While the promise is pending, the state is `connecting`. It may take as long as it wants unless you set `connectTimeout`. That ends the attempt but not your request, so give the request a limit too.
- After `close()` or `restart()` a result that arrives late is ignored. A result that is not a valid URL stops the client (`fatal`), as an invalid string does. The reason is then in `state.error.cause`.
- `client.url` is the latest result. It may contain a token, so the client keeps it out of its logs and error messages. It does log the message of an error your function throws.

### Message validation

`In` alone is only a promise to the compiler. `jsonCodec()` does not check what arrives, and delivers text that is not valid JSON as a plain string. To check every incoming message, pass a [Standard Schema](https://standardschema.dev) from zod, valibot, arktype or another library:

```typescript
import { schemaCodec, WebSocketClient } from "js-websocket-reconnect-client";
import { z } from "zod";

const ChatMessage = z.object({ type: z.literal("chat"), text: z.string() });
const chat = new WebSocketClient("wss://example.com", undefined, { codec: schemaCodec(ChatMessage) });

chat.on("message", ({ data }) => console.log(data.text)); // typed and checked
chat.on("messageerror", ({ error }) => console.warn(error.message, error.cause)); // cause: the schema's issues
```

- Only incoming messages are checked. Outgoing ones come from your own code, and `Out` covers them at compile time.
- `message` delivers the schema's output, with defaults and transforms applied.
- The schema must be synchronous. An asynchronous one rejects every message.
- `schemaCodec(schema, codec)` wraps another codec instead of `jsonCodec()`.
- The package does not depend on any schema library, and bundlers leave `schemaCodec` out when it is not used. In CommonJS and UMD it is `WebSocketClient.schemaCodec`.

### Limits to know about

- **"Sent" is not "delivered".** `send()` and `sendAsync()` report that the message was handed to the socket. What was in transit when a connection drops is lost, and is not sent again. If every message matters, have the server acknowledge message ids, repeat unacknowledged ones, and ignore duplicates.
- **The queue counts messages, not bytes.** It keeps a copy of binary data, and on open everything is written at once. In a local test on Node.js, 100 messages of 1 MB took about 100 MB while queued and blocked the event loop for about 0.1 s; 10,000 messages of 1 kB blocked it for about 30 ms (`scripts/bench-queue.mjs`). With large messages, lower `maxQueueSize`, and check `getBufferedAmount()` before sending more on an open connection.
- **Connecting has no time limit by default.** Browsers have limits of their own, which differ and can be minutes. `ws` has none unless you configure it, and the heartbeat only starts once the connection is open. Set `connectTimeout` to limit every attempt. The `signal` of `connect()` stops the waiting, not the attempt.
- **The heartbeat checks the connection, not your protocol.** Any incoming data counts, including a message the codec rejects. If a pong must be valid or match its ping, check that in your own `message` listener and call `restart()`.
- **Incoming data is untrusted.** Use `schemaCodec()` (see above), and limit the message size on the server or proxy: the client cannot refuse a large message before it has arrived.
- **Logs can contain data.** With the default `console` logger, errors include exception messages and, when nobody listens to `messageerror`, the schema's issues. If messages are sensitive, pass a `logger` that redacts, and handle `messageerror`.

## 📚 API

### Events: `on(type, listener)` returns an unsubscribe function; `once()` and `off()` also exist

| Event | Payload |
|---|---|
| `open` | `Event` |
| `message` | `{ data: In, event: MessageEvent }` |
| `messageerror` | `{ error: WebSocketClientError, event: MessageEvent }`: the codec rejected an incoming message (code `DECODE`). The message is dropped and the connection stays open. Logged if nobody listens. |
| `close` | `CloseEvent`. Synthetic when the socket is replaced before its own close event: `{ code: 1000, reason: "Client restart" }` for `restart()`, `{ code: 1006, reason: "Heartbeat timeout" }` for a heartbeat timeout, `{ code: 1006, reason: "Connect timeout" }` when `connectTimeout` runs out, and the code and reason given to `close()` (default 1000) when `connect()` or `restart()` replaces a socket that is still closing. With a URL function, also when an attempt ends before it has a socket: code 1006 if the function failed or its result cannot be used, or the code and reason given to `close()`. Synthetic events have no `target`. |
| `error` | `Event` |
| `statechange` | `{ prev: ConnectionState, next: ConnectionState }` |
| `reconnecting` | `{ attempt, delay }`, emitted after `close` when a retry is scheduled |
| `reconnectfailed` | `{ attempts }` |

Any number of listeners can subscribe. A listener that throws is logged and does not affect the client or the other listeners. This does not cover the promise of an `async` listener, so handle its errors yourself:

```typescript
client.on("message", ({ data }) => {
	fetch("/messages", { method: "POST", body: JSON.stringify(data) }).catch((error) => console.error("not saved", error));
});
```

Every listener gets the events in the order they happened. When a listener changes the state (for example calls `close()`), the resulting events are delivered after all listeners got the current one, so `client.state` can already be newer than the `next` a listener receives.

### Connection

| Method | Description |
|---|---|
| `connect({ signal }?): Promise<void>` | Resolves on open and rejects (`CONNECT_FAILED`) if this attempt fails. Joins an attempt that is already in progress. The `signal` only stops the waiting, not the connection. Ignoring the promise is safe. |
| `close(code?, reason?)` | Closes without reconnecting. Buffered messages and pending promises reject with `CLOSED_BY_CLIENT`. `connect()` works again afterwards. |
| `shutdown(timeout = 5000)` | `close()`, then waits for the close event, at most `timeout` ms (`Infinity`: no limit). Resolves in both cases. |
| `restart()` | Replaces the socket and connects immediately. |
| `state` | `ConnectionState`: `{ kind: "idle" \| "connecting" \| "open" \| "waiting" \| "closing" \| "closed", ... }` |
| `isConnected()`, `isConnecting()`, `retryNumber`, `getQueueSize()` | Shortcuts. |
| `getCurrentState()`, `getUrl()`, `getProtocol()`, `getExtensions()`, `getBinaryType()`, `getBufferedAmount()` | Values from the current or last socket, or `null`. |

### Sending

| Method | Description |
|---|---|
| `send(data): boolean` | Sends, or buffers while offline. The message is encoded immediately. Returns `false` if it was dropped (unserializable, queue full), including after `close()` and once the client stopped reconnecting (see `state.error`). |
| `sendAsync(data, { timeout = 10000, signal }?)` | Resolves once the message is handed to the socket. A `timeout` of `0` or `Infinity` waits without a limit. Rejects immediately after `close()` or once the client stopped reconnecting. |

### Errors

Every error is a `WebSocketClientError` with a `code`: `ABORTED`, `CLOSED_BY_CLIENT`, `CONNECT_FAILED`, `DECODE` (only in `messageerror`), `INVALID_OPTIONS` (thrown by the constructor and the backoff functions, and for an invalid `timeout` of `sendAsync()` or `shutdown()`), `INVALID_SOCKET`, `NO_IMPLEMENTATION`, `QUEUE_FULL`, `RECONNECT_EXHAUSTED`, `RECONNECT_REJECTED`, `SEND_FAILED` (the open socket refused the payload), `SERIALIZE` or `TIMEOUT`.

```typescript
import { WebSocketClientError } from "js-websocket-reconnect-client";

try {
	await client.sendAsync(message, { timeout: 2000 });
} catch (error) {
	if (error instanceof WebSocketClientError && error.code === "TIMEOUT") retryLater();
}
```

### Deprecated: removed in 1.0

`addOnOpenHandler` / `addOnMessageHandler` / `addOnCloseHandler` / `addOnErrorHandler` and the `onOpen` / `onMessage` / `onClose` / `onError` properties still work. Each holds one handler, and setting a new one replaces it. Use `on()` instead. `close(true)` → `restart()`. `close(false, code, reason)` → `close(code, reason)`.

## 🧪 Development

Development requires Node.js 22.12+ (see `.nvmrc`) and Yarn 4 (via Corepack: `corepack enable`). The published package runs on Node.js 20+.

```bash
git clone https://github.com/ratep1/js-websocket-reconnect-client.git
cd js-websocket-reconnect-client
corepack enable
yarn install
```

| Script | Description |
|---|---|
| `yarn test` / `yarn test:watch` / `yarn test:coverage` | Run the Vitest suite |
| `yarn test:browser` / `yarn test:runtime` / `yarn test:mutation` | Real browsers, Node.js/Bun/Deno, mutation testing |
| `yarn test:scripts` | Test the scripts of the mutation job in CI |
| `yarn typecheck` | Type-check library, tests and examples |
| `yarn check` / `yarn check:fix` | Biome lint + format check / auto-fix |
| `yarn format` | Format with Biome |
| `yarn build` | Build ESM, CJS, UMD and typings into `dist/` (tsdown) |
| `yarn check:package` | Validate the built package (publint, are-the-types-wrong, ES2020 syntax, API report, typings, README examples) |
| `yarn api:update` | Update the public API report after an API change |
| `yarn run docs` | Generate the API docs into `temp/docs` |
| `yarn size` | Check the bundle size budget (size-limit) |
| `yarn publish:dry` | All checks plus `npm publish --dry-run` |

See [docs/PUBLISHING.md](docs/PUBLISHING.md) for the release process and [examples/](examples/) for usage examples.

## 🤝 Contributing

Pull requests go to `develop`. See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

## 📄 License

MIT. See [LICENSE](LICENSE). Release notes are in [CHANGELOG.md](CHANGELOG.md).
