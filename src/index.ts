import { WebSocketClient } from "./client.ts";

export type {
	ClientEvents,
	CloseHandler,
	ConnectOptions,
	ErrorHandler,
	EventHandler,
	MessageHandler,
	SendAsyncOptions,
	UrlProvider,
} from "./client.ts";
export type { Clock, TimerHandle } from "./clock.ts";
export type { WebSocketConstructor, WebSocketLike } from "./connection.ts";
export { WebSocketClientError, type WebSocketClientErrorCode } from "./errors.ts";
export type { Logger, ReconnectPolicy, ResolvedOptions, WebSocketClientOptions } from "./options.ts";
export type { ClosedReason, ConnectionState } from "./state.ts";
export {
	type BackoffStrategy,
	type ConstantBackoffOptions,
	constantBackoff,
	type ExponentialBackoffOptions,
	exponentialBackoff,
} from "./strategies/backoff.ts";
export { type Codec, jsonCodec, type OutgoingPayload, rawCodec, type WebSocketBinaryData } from "./strategies/codec.ts";
export {
	type StandardSchema,
	type StandardSchemaIssue,
	type StandardSchemaResult,
	schemaCodec,
} from "./strategies/schema.ts";
export { WebSocketClient };
export default WebSocketClient;
