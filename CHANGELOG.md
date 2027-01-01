# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0](https://github.com/ratep1/js-websocket-reconnect-client/compare/v0.1.0...v0.2.0) (2026-12-31)


### Features

* accept a function that returns the URL ([e184494](https://github.com/ratep1/js-websocket-reconnect-client/commit/e184494495c58bfe9238437fcc79bd11f6baeefb))
* accept a function that returns the URL ([535dc9b](https://github.com/ratep1/js-websocket-reconnect-client/commit/535dc9ba11bd87b553f597dc73c9cf728c33d7aa))
* limit how long an attempt may take with connectTimeout ([c157b93](https://github.com/ratep1/js-websocket-reconnect-client/commit/c157b9347b4bab51401a2a5cf3713d074d0a6d6d))
* limit how long an attempt may take with connectTimeout ([b519e4a](https://github.com/ratep1/js-websocket-reconnect-client/commit/b519e4a06b1b55d92ae261410d9af23b1c25a9d7))
* URL function and connectTimeout for 0.2.0 ([6953570](https://github.com/ratep1/js-websocket-reconnect-client/commit/6953570707f7f4135cdd041dbe5f1dd2e7c225d4))

## [0.1.0](https://github.com/ratep1/js-websocket-reconnect-client/compare/v0.0.15...v0.1.0) (2026-12-24)


### ⚠ BREAKING CHANGES

* the constructor, exponentialBackoff() and constantBackoff() throw INVALID_OPTIONS for values of the wrong type or range, which used to be accepted silently.
* drop never-released deprecated APIs, document 0.0.15 removals
* strings are sent as-is (no JSON quoting), connect() returns a Promise, rejections are WebSocketClientError, CJS typings use `export =`. ESM has named exports; CJS/UMD still export the class.

### Features

* rewrite client as an explicit state machine with pluggable strategies ([3779c56](https://github.com/ratep1/js-websocket-reconnect-client/commit/3779c565c0173cc3727967545218beaa091ae385))
* validate options, check incoming messages with Standard Schema ([69f8ac0](https://github.com/ratep1/js-websocket-reconnect-client/commit/69f8ac0363e5a25ae81ddfd44ef92cd12cdd0d58))


### Bug Fixes

* accept null and empty protocols and null options again ([14b3d0a](https://github.com/ratep1/js-websocket-reconnect-client/commit/14b3d0aa46883950d4b74910d4379adde7d32f5e))
* address review findings in sending, backoff, disposal and events ([807d65e](https://github.com/ratep1/js-websocket-reconnect-client/commit/807d65e88774b479b2871c5efb81ef65c478a8ab))
* allow a binaryType that only the given implementation supports ([a750ee9](https://github.com/ratep1/js-websocket-reconnect-client/commit/a750ee9abf19500f529198e9ba211cf2edab5e71))
* apply the timer limit with any clock, treat Infinity as no timeout ([fb20167](https://github.com/ratep1/js-websocket-reconnect-client/commit/fb201678da5f6d7677cb155644cb1f57f8d89883))
* ci release workflow ([3255aa5](https://github.com/ratep1/js-websocket-reconnect-client/commit/3255aa59c73f76cd86b5116c816be5df2d742de7))
* deliver events to every listener in the order they happened ([5480786](https://github.com/ratep1/js-websocket-reconnect-client/commit/5480786090eb2b9b0aefe55ada21d507384db414))
* do not report reconnectfailed after a listener reconnected ([b48f9ae](https://github.com/ratep1/js-websocket-reconnect-client/commit/b48f9ae75ae24dc1290e9c406b5437acbfd8a2ba))
* drop payloads an open socket refuses, copy buffered binary data ([2f3b638](https://github.com/ratep1/js-websocket-reconnect-client/commit/2f3b6382d01da4e37cb5ea709cda9f8daa35b82f))
* encode on send, standalone heartbeat timeout, document new reconnect timing ([3bf7dc0](https://github.com/ratep1/js-websocket-reconnect-client/commit/3bf7dc080ab7d578527e85a39203750bae0fa09d))
* keep decisions made by callbacks, codecs, loggers and sockets ([6a96fa0](https://github.com/ratep1/js-websocket-reconnect-client/commit/6a96fa0d2d3087b4a5c5e3f0d216c691a50b61d6))
* keep decisions made by callbacks, codecs, loggers and sockets during an operation ([777b2eb](https://github.com/ratep1/js-websocket-reconnect-client/commit/777b2ebc7d8e1e592b0989d7c33292faab283ba5))
* keep waiting when a timeout is longer than timers support ([582ef5a](https://github.com/ratep1/js-websocket-reconnect-client/commit/582ef5ac1c6b0df0a9b8380dfc3c7d50f00d0d0c))
* keep WebSocketClientError.cause on ES2020 engines ([125e8d4](https://github.com/ratep1/js-websocket-reconnect-client/commit/125e8d45d62d6e7a8b14c308ddb4bfe032ca30f5))
* let a logger call the client during any operation ([b917c3d](https://github.com/ratep1/js-websocket-reconnect-client/commit/b917c3df359c9047d9825f09c230668bf4be155d))
* log a heartbeat timeout without guessing what follows ([e8c565c](https://github.com/ratep1/js-websocket-reconnect-client/commit/e8c565cfdabfa7e02bb74732b7ed8ca36faffb93))
* reject detached buffers with SERIALIZE instead of throwing ([0f61ac7](https://github.com/ratep1/js-websocket-reconnect-client/commit/0f61ac7590c17986a7ab0b0a8c5137fa725d85db))
* report binary types beyond the standard ones ([fed221c](https://github.com/ratep1/js-websocket-reconnect-client/commit/fed221c64e9f4a625bd563b0e4d7aae1cd8f8299))
* report close when a closing socket is replaced; align release and Node docs ([8b729db](https://github.com/ratep1/js-websocket-reconnect-client/commit/8b729dbcdb83ced9a9171e8a0f0ee285ae2a1894))
* resolve shutdown() before close listeners run; fix release and close docs ([f952c71](https://github.com/ratep1/js-websocket-reconnect-client/commit/f952c714635caf8275b4988ab9ae96f0eabf104e))
* send a Blob without a type tag as binary (React Native) ([f052ef3](https://github.com/ratep1/js-websocket-reconnect-client/commit/f052ef35f1c20bf9e06a8d1e5b3301ee326d3237))
* survive throwing user callbacks, separate on()/once() unsubscribes ([c1ce43e](https://github.com/ratep1/js-websocket-reconnect-client/commit/c1ce43ed722ca6c7a0c4d2f16ca8687ebbd85879))


### Code Refactoring

* drop never-released deprecated APIs, document 0.0.15 removals ([1332f0d](https://github.com/ratep1/js-websocket-reconnect-client/commit/1332f0d457ca6138fe0ef02d114a917da10edc93))

## 0.1.0 in detail

### ⚠️ Breaking changes
- **Default reconnect timing changed.** Delays now grow exponentially (1 s, 2 s, 4 s, … up to 30 s) with 0–300 ms jitter, instead of a fixed `reconnectRetryTimeout` (1 s) between attempts. With the defaults the client now gives up after about 3 minutes instead of about 10 seconds. The attempt counter also resets only after a connection stayed open for `resetBackoffAfter` (5 s), not on every open. To keep the old timing: `{ backoff: constantBackoff(1000, { jitter: 0 }), resetBackoffAfter: 0 }`. The legacy `reconnectRetryTimeout: 0` still disables reconnecting, but prefer `shouldReconnect: false`.
- `send()` sends strings as-is (previously they were JSON-encoded, so `"hi"` went out as `"\"hi\""`). Binary data (`ArrayBuffer`, typed arrays, `Blob`) is sent unchanged.
- `retryNumber` is the reconnect attempt that is scheduled or in progress. Inside a close handler it is already the number of the next attempt, and it is `0` once the client has given up (it used to stay at the maximum). Replace checks like `retryNumber >= max` with `on("reconnectfailed")` or `client.state.reason === "exhausted"`.
- `connect()` returns a `Promise<void>`. If the promise is ignored, no unhandled rejection is raised.
- `restart()` and a heartbeat timeout report a synthetic close event to `onClose`, because the old socket is replaced immediately. The same happens when `connect()` or `restart()` replaces a socket that `close()` is still closing; that event carries the code and reason given to `close()`. Synthetic events have no `target` (`null`), so read the address from `client.url`.
- Getters return `null` without a socket, and are typed accordingly (previously `any`).
- **Invalid options now throw** a `WebSocketClientError` with the code `INVALID_OPTIONS` from the constructor. This affects plain JavaScript and values from configuration: numeric strings (`"5000"`), `NaN`, negative numbers, `null`, strings instead of booleans, an unknown `errorPolicy`, a `backoffMax` below `backoffBase`, a fractional `maxQueueSize` or number of attempts, a `clock`, `codec` or `backoff` without its methods, a `logger` whose methods are not functions, and a `binaryType` other than `"blob"` or `"arraybuffer"` without a `WebSocketImpl` (pass the global `WebSocket` there if your runtime supports more). An invalid `timeout` rejects `sendAsync()` and `shutdown()` the same way (the client still closes). They used to be accepted silently; a negative or `NaN` delay, for example, reconnected in a loop without a pause.
- `debug: true` logs state changes through `logger.debug` (by default `console.debug`, which Chrome hides unless "Verbose" is on), not every event through `console.log`. Use `on()` to log messages and close codes.
- `reconnect()` was removed. Use `connect()`, or `restart()` to replace a live connection. Automatic reconnects need no call.
- The public `shouldClose` / `shouldRestart` fields were removed, and `webSocket` / `retryNumber` are now read-only getters (an assignment is ignored, or a `TypeError` in strict mode, which includes ES modules). `url`, `protocols` and `options` are `readonly` in the typings.
- CommonJS typings now use `export =` (`dist/index.d.cts`), matching the runtime `module.exports = WebSocketClient`.

### Architecture
- The client is an explicit state machine (`idle / connecting / open / waiting / closing / closed`). Each state owns its socket or timer, and the resources are released on exit. Exposed as `client.state` and the `statechange` event.
- Split into small modules: `Connection` (one socket per attempt; events from replaced sockets are impossible), `OutgoingQueue`, `Heartbeat`, `TypedEmitter`, strategies (`backoff`, `codec`), injectable `Clock`.
- Strategy pattern: `backoff` (`exponentialBackoff`, `constantBackoff` or custom), `reconnectPolicy`, and `codec` (`jsonCodec`, `rawCodec` or custom). The flat options remain as shorthands.
- Observer pattern: `on` / `once` / `off` with multiple typed listeners (`open`, `message`, `close`, `error`, `messageerror`, `statechange`, `reconnecting`, `reconnectfailed`). A throwing listener is isolated.
- Generic `WebSocketClient<In, Out>` with typed messages.
- All rejections are `WebSocketClientError` with a `code`.
- `AbortSignal` for `connect({ signal })` and `sendAsync(data, { signal })`.
- `addOnXHandler`, the `onX` properties, `close(boolean)` and `reconnectRetryTimeout` are deprecated (removed in 1.0).
- ESM build: named exports. CJS/UMD build: the class itself, with helpers as statics.

### Added
- Exponential backoff with jitter: `backoffBase`, `backoffMax`, `backoffJitter`. `reconnectRetryTimeout` is deprecated and now maps to `backoffBase`.
- Outgoing message buffer while disconnected (`maxQueueSize`), flushed in order on open. Messages are encoded when `send()` / `sendAsync()` is called, so an unserializable value is reported right away (`false` / `SERIALIZE`), and binary data is copied into the buffer, so reusing a buffer afterwards does not change what is sent. A payload the open socket refuses is dropped (`SEND_FAILED`) instead of blocking the messages behind it. Once the client has stopped reconnecting (`closed` with reason `exhausted`, `policy` or `fatal`), `send()` returns `false` and `sendAsync()` rejects with `state.error`; `connect()` re-enables sending.
- `schemaCodec(schema)`: checks incoming messages with any Standard Schema library (zod, valibot, arktype), without adding a dependency. Outgoing messages are not checked.
- `messageerror` event with a `DECODE` error for messages the codec rejects. They used to be only logged.
- `sendAsync(data, { timeout, signal })` (also `sendAsync(data, timeout)`).
- Heartbeat: `pingMessage` every `heartbeatInterval` ms, and a reconnect after `heartbeatTimeout` ms without any received message. The two work independently.
- `WebSocketImpl`, so the client works in Node.js without a global `WebSocket`. It is typed structurally (`WebSocketLike`), so the `ws` class is accepted without a cast. Also `binaryType`, `logger`, `errorPolicy`.
- `resetBackoffAfter` (default 5000 ms): the reconnect attempt counter only resets once a connection has stayed open that long, so a server that accepts and immediately drops still backs off and eventually exhausts the attempts.
- `shutdown()`, `isConnected()`, `isConnecting()`, `getQueueSize()`.
- Exported types: `WebSocketClientOptions`, handler types, `WebSocketConstructor`, `WebSocketLike`, `Logger`.

### Fixed
- Delays and timeouts longer than timers support (about 24.8 days) fired immediately; they are now capped. `sendAsync(data, { timeout: Infinity })` and `shutdown(Infinity)` wait without a limit. A `backoffBase` above 30 s was cut to 30 s when `backoffMax` was not set.
- `restart()` left the client in "restart mode" forever, so a later `close()` reconnected anyway.
- `close()` during a reconnect delay did not cancel the pending reconnect.
- A second `connect()` leaked the previous socket.
- `send()` while connecting threw and dropped the message.
- No feedback when reconnect attempts were exhausted.
- Type errors under `strict` (`tsc` failed on `getCurrentState()`).
- Disposing a `ws` socket that was still connecting (`restart()`, or `close()` then `connect()`) crashed Node.js with an unhandled `error` event.
- `sendAsync()` with `maxQueueSize: 0` rejected with `QUEUE_FULL` even while connected.
- `send()` wrote to a socket that was already `CLOSING`, silently losing the message; it is now buffered and delivered after the reconnect.
- A `statechange` listener calling `close()` or `restart()` on `open` left the heartbeat timer running, resolved `connect()` and emitted `open` anyway.
- `off(type, fn)` did not remove a listener added with `once(type, fn)`.
- `WebSocketBinaryData` is now `BufferSource | Blob`, and `SharedArrayBuffer`-backed or detached (transferred) buffers are rejected with `SERIALIZE` instead of throwing. `SharedArrayBuffer`-backed data was never valid for `WebSocket.send()`, and TypeScript 7's DOM types reject it.

- Code that runs inside an operation of the client can change its state safely; the latest decision wins:
  - Messages stay queued when the socket starts closing while the queue is being written. They used to be reported as sent and were lost.
  - `close()`, `restart()` and `connect()` called from `reconnectPolicy` or `backoff` are no longer overwritten by the retry.
  - A message whose encoding (`toJSON()`, a getter, a codec) closes the client or aborts the signal is dropped instead of being buffered for a later connection.
  - A socket implementation that calls `onclose` from inside `close()`, or that cannot be closed, no longer leaves the client in `closing`.
  - A logger that throws no longer interrupts the client. Dropped messages are logged together in one line.
- `shutdown()` leaves nothing behind after its timeout, and waits only for its own connection.
- A socket implementation that throws while its handlers or `binaryType` are set ends in `closed` with `INVALID_SOCKET`, instead of throwing from `connect()` and leaving the socket open.
- Correcting the system clock no longer resets or prolongs the backoff.
- Binary data from another window or iframe is sent as binary instead of as JSON.
- Clearing a legacy `onX` handler no longer removes the same function added with `on()`.

### Tooling
- 360+ tests with a deterministic mock WebSocket and a real `ws` server, including property-based tests (random sequences of calls and events) and a chaos test (randomly dropped connections). The built package is also tested in Chromium, Firefox and WebKit, and on Node.js, Bun and Deno. Mutation testing runs on every PR that changes the source or its tests.
- The built package is checked before every release: publint, are-the-types-wrong, ES2020 syntax, bundle size, typings for ESM and CommonJS consumers, README examples, and a report of the public API (`docs/api`) that makes API changes visible in review.
- Releases use release-please: version, changelog, tag and GitHub release come from Conventional Commits, and npm publishing runs in a separate job with provenance and trusted publishing. This replaces the manual version bump and its scripts.
- The source can be published to JSR as `@ratep1/js-websocket-reconnect-client`, and API docs are generated with TypeDoc.
- CI: coverage thresholds, tests of the CI scripts, unused code (knip), duplicate and vulnerable dependencies, CodeQL, OpenSSF Scorecard, workflow linting, actions pinned to commits, and a bundle size comparison on every PR. Dependabot updates go to `develop`.
- `yarn typecheck`. The Biome 2 fix scripts were broken (`--apply` → `--write`). Husky runs the local `lint-staged`.
- Development requires Node.js 22.12+ (`devEngines`, `.nvmrc`), because Vitest 5 and lint-staged 17 no longer support Node 20. The published package itself still supports Node.js 20+ (`engines`), with `WebSocketImpl` from `ws` where there is no global `WebSocket`; CI smoke-tests the built package on Node 20.
- CI on Node 22/24/26. Codecov upload no longer fails the build when the token is missing.
- Upgraded all dependencies to their latest majors: TypeScript 7 (native compiler), Vite 8 (Rolldown), Vitest 5, Biome 2.6, lint-staged 17, `@types/node` 26, Yarn 4.19, plus all GitHub Actions.
- Build moved from Vite library mode + API Extractor to **tsdown** (one config for ESM, CJS, UMD and both `.d.ts`/`.d.cts`). The ESM file is now `dist/index.js` (was `dist/index.esm.js`); use the `exports` map rather than file paths. The published typings still work with TypeScript 5.4+.
- `package.json` version synced with npm (it was 0.0.14 while npm had 0.0.15).

## [0.0.15] - 2025-10-29

### 🛠 Release workflow changes

- Releases are created by the manual **Release** workflow (`workflow_dispatch`), which publishes to npm and tags `vX.Y.Z`. (An earlier version of this entry described tag-push publishing, which was never implemented.)
- The workflow no longer commits version bumps to the protected `master` branch. Version commits should be done via pull requests; releases are created from tags.
- Documentation updated to reflect protected-branch policy and tag-based publishing.

### 🧭 Local developer notes

- The repository uses Yarn (modern) as the preferred package manager. If `yarn` is not available locally, enable Corepack and activate Yarn:

```zsh
corepack enable
corepack prepare yarn@stable --activate
yarn --version
```

This ensures `yarn` (Berry) is available in zsh shells without a separate global install.


### 🎉 Complete Project Modernization

### Added
- **Modern TypeScript 5.9.3** - Upgraded from legacy TypeScript 3.6.4
- **Biome 2.2.6** - Ultra-fast unified linting and formatting (replaced ESLint + Prettier)
- **Vite 7.1.10** - Lightning-fast build system with multi-format output (ESM, CJS, UMD)
- **Vitest 3.2.4** - Native TypeScript testing framework (replaced Jest)
- **Yarn Modern 4.10.3** - Latest package manager with Zero-Installs support
- **GitHub Actions CI/CD** - Automated testing and deployment pipeline
- **Comprehensive test suite** - 33 tests with full coverage of all features
- **Type definitions** - Proper TypeScript interfaces and type safety
- **Development tooling** - Watch modes, coverage reports, and modern workflow
- **Examples directory** - Usage demonstrations and integration examples
- **Enhanced documentation** - Complete API reference and setup guides

### Fixed
- **Critical WebSocket state constants bug** - Fixed off-by-one error (states were 1-4, now correctly 0-3)
- **Send method error handling** - Now gracefully catches WebSocket errors and returns `false`
- **Reconnection logic** - Fixed retry limit checking (`>=` instead of `>`)
- **Constructor interface mismatch** - Unified and properly typed interfaces
- **Test reliability issues** - All tests now pass consistently
- **Type safety violations** - Full strict TypeScript compliance
- **Package.json exports field** - Corrected condition order for proper TypeScript resolution

### Changed
- **Build system** - Migrated from tsc to Vite for 10x faster builds
- **Testing framework** - Migrated from Jest to Vitest for native TypeScript support
- **Code quality tools** - Replaced ESLint + Prettier with Biome for unified tooling
- **Target environment** - Updated to ES2020 with modern browser support
- **Package exports** - Modern dual package (ESM/CJS) with proper type definitions
- **Development workflow** - Modern toolchain with instant feedback

### Improved
- **Error handling** - Comprehensive try-catch blocks and graceful degradation
- **Test coverage** - 95%+ code coverage with edge case testing
- **Type safety** - Strict TypeScript with `exactOptionalPropertyTypes`
- **Developer experience** - Hot reloading, watch modes, and fast tooling
- **Bundle optimization** - Tree-shaking and multiple output formats
- **Documentation quality** - Complete rewrite with modern formatting
- **Code organization** - Better separation of concerns and interfaces

### Technical Details
- **Vitest globals configuration** - Simplified test syntax without imports
- **Mock WebSocket improvements** - Better connection simulation and failure testing
- **Build exclusions** - Comprehensive file exclusions for faster processing
- **Yarn Modern integration** - Proper `.gitignore` and tool configurations
- **Biome VCS integration** - Automatic respect for Git ignore patterns
- **Coverage reporting** - V8 native coverage with HTML/LCOV outputs

### Breaking Changes
- **Node.js requirement** - Now requires Node.js 20+ for modern tooling
- **TypeScript requirement** - Projects using this library should use TypeScript 5.x
- **Import changes** - ESM imports are now preferred (CJS still supported)

### Migration Guide
- Update TypeScript to 5.9.3 for best compatibility
- Use modern Node.js (20+) for development
- Consider migrating to ESM imports for better tree-shaking
- Review any custom WebSocket state checking code (constants changed)

## [0.0.13 and earlier]

### Legacy versions
- Basic WebSocket client functionality
- Simple reconnection logic
- TypeScript 3.x support
- Basic documentation

---

## Future Roadmap

- Optional reconnect on `online` / `visibilitychange` browser events
