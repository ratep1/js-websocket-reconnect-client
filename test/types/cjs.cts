// Type tests for the built CJS typings (dist/index.d.cts): `require()` returns the class, and the
// types are reachable through the namespace added by scripts/build-cjs-types.mjs.
import WebSocketClient = require("js-websocket-reconnect-client");

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const expectType = <_T extends true>() => {};

const options: WebSocketClient.WebSocketClientOptions<{ a: number }, string> = {
	backoff: WebSocketClient.constantBackoff(5),
	codec: WebSocketClient.jsonCodec(),
};
const client: WebSocketClient<{ a: number }, string> = new WebSocketClient("ws://x", undefined, options);
client.on("message", ({ data }) => expectType<Equal<typeof data, { a: number }>>());

// Every type exported by the ESM build exists in the namespace.
type All = [
	WebSocketClient.BackoffStrategy,
	WebSocketClient.ClientEvents<number>,
	WebSocketClient.Clock,
	WebSocketClient.ClosedReason,
	WebSocketClient.CloseHandler,
	WebSocketClient.Codec<number, string>,
	WebSocketClient.ConnectionState,
	WebSocketClient.ConnectOptions,
	WebSocketClient.ConstantBackoffOptions,
	WebSocketClient.ErrorHandler,
	WebSocketClient.EventHandler,
	WebSocketClient.ExponentialBackoffOptions,
	WebSocketClient.Logger,
	WebSocketClient.MessageHandler,
	WebSocketClient.OutgoingPayload,
	WebSocketClient.ReconnectPolicy,
	WebSocketClient.ResolvedOptions<number, string>,
	WebSocketClient.SendAsyncOptions,
	WebSocketClient.StandardSchema<number>,
	WebSocketClient.StandardSchemaIssue,
	WebSocketClient.StandardSchemaResult<number>,
	WebSocketClient.TimerHandle,
	WebSocketClient.WebSocketBinaryData,
	WebSocketClient.WebSocketClientError,
	WebSocketClient.WebSocketClientErrorCode,
	WebSocketClient.WebSocketConstructor,
	WebSocketClient.WebSocketLike,
];
expectType<Equal<WebSocketClient.ClientEvents<number>["message"]["data"], number>>();
expectType<Equal<WebSocketClient.ClosedReason, "client" | "policy" | "exhausted" | "fatal">>();
void (0 as unknown as All);

const schema: WebSocketClient.StandardSchema<{ a: number }> = {
	"~standard": { version: 1, vendor: "test", validate: () => ({ value: { a: 1 } }) },
};
expectType<
	Equal<ReturnType<typeof WebSocketClient.schemaCodec<{ a: number }>>, WebSocketClient.Codec<{ a: number }>>
>();
new WebSocketClient("ws://x", undefined, { codec: WebSocketClient.schemaCodec(schema) }).on("message", ({ data }) =>
	expectType<Equal<typeof data, { a: number }>>(),
);

const error = new WebSocketClient.WebSocketClientError("TIMEOUT", "x");
error satisfies WebSocketClient.WebSocketClientError;
// @ts-expect-error there is no `.default` on the CommonJS export
void WebSocketClient.default;
