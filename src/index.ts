import { WebSocketClient } from "./client";

export type {
	ClientEvents,
	CloseHandler,
	ConnectOptions,
	ErrorHandler,
	EventHandler,
	MessageHandler,
	ReconnectFailedHandler,
	SendAsyncOptions,
} from "./client";
export type { Clock, TimerHandle } from "./clock";
export type { WebSocketConstructor, WebSocketLike } from "./connection";
export { WebSocketClientError, type WebSocketClientErrorCode } from "./errors";
export type { Logger, ReconnectPolicy, ResolvedOptions, WebSocketClientOptions } from "./options";
export type { ClosedReason, ConnectionState } from "./state";
export {
	type BackoffStrategy,
	type ConstantBackoffOptions,
	constantBackoff,
	type ExponentialBackoffOptions,
	exponentialBackoff,
} from "./strategies/backoff";
export { type Codec, jsonCodec, type OutgoingPayload, rawCodec, type WebSocketBinaryData } from "./strategies/codec";
export { WebSocketClient };
export default WebSocketClient;
