# WebSocket Client with Automatic Reconnect

[![npm version](https://img.shields.io/npm/v/js-websocket-reconnect-client.svg)](https://www.npmjs.com/package/js-websocket-reconnect-client)
[![CI/CD](https://github.com/ratep1/js-websocket-reconnect-client/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ratep1/js-websocket-reconnect-client/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/ratep1/js-websocket-reconnect-client/branch/main/graph/badge.svg)](https://codecov.io/gh/ratep1/js-websocket-reconnect-client)

A small (~5 kB gzipped), dependency-free TypeScript wrapper around the standard `WebSocket` that keeps the connection alive.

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

## 🧭 How it works

The client is an explicit state machine. `client.state` and the `statechange` event expose it:

```
idle / waiting / closing / closed ──connect()──▶ connecting ──opened──▶ open
any ──restart()──▶ connecting
connecting / open ──connection lost, heartbeat timeout──▶ waiting (backoff) ──timer──▶ connecting
connecting / open ──lost, but no more attempts / policy says no──▶ closed { reason: "exhausted" | "policy" }
any ──a new socket cannot be created──▶ closed { reason: "fatal" }

connecting / open ──close()──▶ closing ──▶ closed { reason: "client" }
idle / waiting ──close()──▶ closed { reason: "client" }
```

Each state owns exactly the resources that exist in it: a socket in `connecting`, `open` and `closing`, a timer in `waiting`. When the state is left, they are released. This makes leaked timers and events from replaced sockets impossible by construction.

A `reconnectPolicy` or `backoff` that throws, or a `delay()` that returns neither `null` nor a number >= 0, also ends in `closed` with the reason `fatal`.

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
new WebSocketClient<In, Out>(url: string, protocols?: string | string[], options?: WebSocketClientOptions<In, Out>)
```

| Option | Default | Description |
|---|---|---|
| `shouldReconnect` | `true` | Reconnect automatically when the connection is lost. |
| `backoff` | `exponentialBackoff(...)` | Reconnect delay strategy: `delay(attempt)` returns ms, or `null` to give up. |
| `reconnectPolicy` | – | `(event, attempt) => boolean`. Return `false` to stop reconnecting, e.g. `(e) => e.code < 4000`. |
| `codec` | `jsonCodec()` | `{ encode(data): string \| binary, decode(raw): In }`. See [Message validation](#message-validation). |
| `backoffBase` / `backoffMax` / `backoffJitter` / `reconnectRetryMaxNumber` | `1000` / `30000` / `300` / `10` | Shorthands for the default `exponentialBackoff`. A `backoffBase` above 30000 raises the default `backoffMax` to the same value. `0` attempts means unlimited. Ignored when `backoff` is set. |
| `parsedMessage` | `true` | Shorthand: `false` selects `rawCodec()`. |
| `maxQueueSize` | `100` | Messages buffered while disconnected; `0` disables buffering (sending while connected still works). |
| `resetBackoffAfter` | `5000` | ms a connection must stay open before the attempt counter resets. A quick accept-then-drop keeps backing off. `0` resets on every open. |
| `heartbeatInterval` / `heartbeatTimeout` | `0` / `0` | Send `pingMessage` every `heartbeatInterval` ms; reconnect when nothing was received for `heartbeatTimeout` ms. Independent of each other. |
| `pingMessage` | – | `string` or `() => string` sent every `heartbeatInterval` ms. |
| `errorPolicy` | `"notify"` | `"close"` also closes the socket on `error` (reconnect still applies). |
| `binaryType` | – | Applied to every new socket. |
| `WebSocketImpl` | global `WebSocket` | WebSocket constructor, e.g. from `ws`. Any class matching `WebSocketLike` works without a cast. |
| `clock` | global timers | `{ now, setTimeout, clearTimeout, setInterval, clearInterval }`. |
| `logger` / `debug` | `console` / `false` | Warnings and errors, plus state changes through `logger.debug` when `debug` is on (Chrome shows `console.debug` only at the "Verbose" level). |
| `reconnectRetryTimeout` | – | **Deprecated** alias for `backoffBase`; `0` disables reconnecting. |

Options are checked in the constructor, which throws a `WebSocketClientError` with the code `INVALID_OPTIONS` for a wrong type or range, for example `heartbeatInterval must be a number from 0 to 2147483647, got "5000"`. Convert values from environment variables first, but keep unset ones `undefined`: `Number(undefined)` is `NaN`, which is rejected. `exponentialBackoff()` and `constantBackoff()` check their arguments the same way. `undefined` means the default.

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

## 📚 API

### Events: `on(type, listener)` returns an unsubscribe function; `once()` and `off()` also exist

| Event | Payload |
|---|---|
| `open` | `Event` |
| `message` | `{ data: In, event: MessageEvent }` |
| `messageerror` | `{ error: WebSocketClientError, event: MessageEvent }`: the codec rejected an incoming message (code `DECODE`). The message is dropped and the connection stays open. Logged if nobody listens. |
| `close` | `CloseEvent`. Synthetic when the socket is replaced before its own close event: `{ code: 1000, reason: "Client restart" }` for `restart()`, `{ code: 1006, reason: "Heartbeat timeout" }` for a heartbeat timeout, and the code and reason given to `close()` (default 1000) when `connect()` or `restart()` replaces a socket that is still closing. Synthetic events have no `target`. |
| `error` | `Event` |
| `statechange` | `{ prev: ConnectionState, next: ConnectionState }` |
| `reconnecting` | `{ attempt, delay }`, emitted after `close` when a retry is scheduled |
| `reconnectfailed` | `{ attempts }` |

Any number of listeners can subscribe. A listener that throws is logged and does not affect the client or the other listeners.

Every listener gets the events in the order they happened. When a listener changes the state (for example calls `close()`), the resulting events are delivered after all listeners got the current one, so `client.state` can already be newer than the `next` a listener receives.

### Connection

| Method | Description |
|---|---|
| `connect({ signal }?): Promise<void>` | Resolves on open and rejects (`CONNECT_FAILED`) if this attempt fails. Joins an attempt that is already in progress. The `signal` only stops the waiting, not the connection. Ignoring the promise is safe. |
| `close(code?, reason?)` | Closes without reconnecting. Buffered messages and pending promises reject with `CLOSED_BY_CLIENT`. `connect()` works again afterwards. |
| `shutdown(timeout = 5000)` | `close()`, then waits for the close event, at most `timeout` ms (`Infinity`: no limit). |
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

Every error is a `WebSocketClientError` with a `code`: `ABORTED`, `CLOSED_BY_CLIENT`, `CONNECT_FAILED`, `DECODE` (only in `messageerror`), `INVALID_OPTIONS` (only thrown, by the constructor and the backoff functions), `INVALID_SOCKET`, `NO_IMPLEMENTATION`, `QUEUE_FULL`, `RECONNECT_EXHAUSTED`, `RECONNECT_REJECTED`, `SEND_FAILED` (the open socket refused the payload), `SERIALIZE` or `TIMEOUT`.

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
