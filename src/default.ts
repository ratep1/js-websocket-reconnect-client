// Entry for the CommonJS and UMD builds: a single default export, so `require()` and the UMD
// global return the class itself. Helpers are available as statics (`WebSocketClient.jsonCodec`, …).
import { WebSocketClient } from "./client.ts";
import { schemaCodec } from "./strategies/schema.ts";

// Only here and not in the class, so ESM bundles that do not use it leave it out.
// scripts/build-cjs-types.mjs adds it to the typings.
Object.assign(WebSocketClient, { schemaCodec });

export default WebSocketClient;
