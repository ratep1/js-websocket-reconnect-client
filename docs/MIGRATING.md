# Moving from `reconnecting-websocket` or `partysocket`

This guide covers [`reconnecting-websocket`](https://www.npmjs.com/package/reconnecting-websocket) 4.4.0 and the general-purpose class of [`partysocket`](https://www.npmjs.com/package/partysocket) 1.3.0 (`partysocket/ws`, also exported as `WebSocket`), which is a fork of it. Both copy the browser's `WebSocket` interface. This package has its own, so moving means changing code, not just an import.

## Stay where you are if

- **the protocols must change between attempts.** `partysocket` accepts a function for them; here only the URL can be a function.
- **another library expects a `WebSocket`-compatible object**, such as one that takes a `WebSocket` class as an option.
- **every kilobyte counts.** This package is about 6 kB compressed, the others about 2.5 kB.

## Before and after

```js
// Before
import ReconnectingWebSocket from "reconnecting-websocket";

const socket = new ReconnectingWebSocket("wss://example.com", [], { maxReconnectionDelay: 20000 });
socket.addEventListener("message", (event) => console.log(JSON.parse(event.data)));
socket.send(JSON.stringify({ type: "hello" }));
```

```typescript
// After
import { WebSocketClient } from "js-websocket-reconnect-client";

const client = new WebSocketClient("wss://example.com", undefined, {
	backoffMax: 20000,
	reconnectRetryMaxNumber: 0, // never give up, like before
	maxQueueSize: Number.POSITIVE_INFINITY, // no limit, like before
});
client.on("message", ({ data }) => console.log(data)); // already parsed
client.connect().catch(() => {}); // a failed first attempt is retried anyway
client.send({ type: "hello" }); // buffered until the connection opens
```

## What behaves differently

1. **Nothing connects until you call `connect()`.** The others connect in the constructor, unless `startClosed` is set.
2. **It gives up after 10 attempts.** The others never do. Set `reconnectRetryMaxNumber: 0` for no limit, or listen to `reconnectfailed`.
3. **The queue holds 100 messages.** The others have no limit. When it is full, `send()` returns `false`.
4. **Incoming text is parsed as JSON**, and objects you send are encoded. Strings are sent as they are. To get the raw data, pass `codec: rawCodec()`.
5. **`close()` drops buffered messages**, and later ones until the next `connect()`. The others keep them for the next `reconnect()`.
6. **There is no connection timeout.** The others give up on an attempt after 4 seconds. See [below](#connection-timeout).
7. **`send()` returns `true` for a buffered message**, and `false` only when the message was dropped. In `partysocket`, `false` also means buffered.

A URL function works as before: `new WebSocketClient(async () => …)` calls it for every attempt.

## Options

| Before | Now |
|---|---|
| `WebSocket` | `WebSocketImpl` |
| `minReconnectionDelay` | `backoffBase` |
| `maxReconnectionDelay` | `backoffMax` |
| `reconnectionDelayGrowFactor` | Always 2. For another factor, pass your own `backoff` (see below) |
| `minUptime` | `resetBackoffAfter` |
| `maxRetries` | `reconnectRetryMaxNumber`. `0` means **no limit** here; to never retry, use `shouldReconnect: false` |
| `maxEnqueuedMessages` | `maxQueueSize` |
| `connectionTimeout` | See [below](#connection-timeout) |
| `startClosed` | Not needed: call `connect()` when you are ready |
| `shouldReconnectOnClose` (`partysocket`) | `reconnectPolicy: (event, attempt) => boolean` |
| `debug` | `debug` |
| `debugLogger` (`partysocket`), a function | `logger`, an object: `{ debug: debugLogger, warn: …, error: … }`. It also receives warnings and errors |

`backoff` replaces `backoffBase`, `backoffMax`, `backoffJitter` **and `reconnectRetryMaxNumber`**: it decides itself when to give up, by returning `null`. For example, a factor of 1.3 with at most 20 attempts:

```typescript
import { WebSocketClient } from "js-websocket-reconnect-client";

const start = 1000 + Math.random() * 4000; // like reconnecting-websocket; partysocket always starts with 3000
const client = new WebSocketClient("wss://example.com", undefined, {
	backoff: {
		delay: (attempt) => (attempt > 20 ? null : Math.min(start * 1.3 ** (attempt - 1), 10000)),
	},
});
```

Without a random part, all clients come back at the same moment after a server restart.

## Methods and properties

| Before | Now |
|---|---|
| `addEventListener(type, fn)`, `onmessage = fn` | `on(type, fn)`, which returns a function that unsubscribes |
| `removeEventListener(type, fn)` | `off(type, fn)` |
| `event.data` in `message` | `data`; the original event is `event` |
| `reconnect()` | `restart()` |
| `close(code, reason)` | `close(code, reason)`, or `await shutdown()` to wait for it |
| `readyState` | `state.kind`, or `isConnected()` |
| `retryCount` | `retryNumber` |
| `bufferedAmount` | `getBufferedAmount()` for the socket, `getQueueSize()` for the number of buffered messages |
| `url`, `protocol`, `extensions` | `getUrl()`, `getProtocol()`, `getExtensions()` |
| `binaryType = value` | the `binaryType` option |

## Connection timeout

```typescript
import { WebSocketClient } from "js-websocket-reconnect-client";

const client = new WebSocketClient("wss://example.com");
let timer: ReturnType<typeof setTimeout> | undefined;
client.on("statechange", ({ next }) => {
	clearTimeout(timer);
	if (next.kind === "connecting") timer = setTimeout(() => client.restart(), 4000);
});
```

`restart()` connects again at once and starts counting attempts from zero. So while the server does not answer, this tries every 4 seconds, without backoff and without a limit.
