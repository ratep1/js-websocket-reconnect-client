// Entry for the CommonJS and UMD builds: a single default export, so `require()` and the UMD
// global return the class itself. Helpers are available as statics (`WebSocketClient.jsonCodec`, …).
import { WebSocketClient } from "./client.ts";

export default WebSocketClient;
