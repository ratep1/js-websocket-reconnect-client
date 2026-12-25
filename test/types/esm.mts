// Type tests for the built ESM typings (dist/index.d.ts), checked by `yarn test:types`.
// Nothing here runs: a wrong type is a compile error, and every `@ts-expect-error` must be needed.
import WebSocketClient, {
	type ClientEvents,
	type ConnectionState,
	constantBackoff,
	jsonCodec,
	type WebSocketClient as Named,
	schemaCodec,
	type UrlProvider,
	WebSocketClientError,
	type WebSocketClientErrorCode,
	type WebSocketClientOptions,
	type WebSocketConstructor,
} from "js-websocket-reconnect-client";
import WS from "ws";
import { z } from "zod";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const expectType = <_T extends true>() => {};

type In = { type: "chat"; text: string };
type Out = { type: "say"; text: string };
const client = new WebSocketClient<In, Out>("ws://x", ["a"], { codec: jsonCodec<In, Out>() });
expectType<Equal<typeof client, Named<In, Out>>>();

client.on("message", ({ data, event }) => {
	expectType<Equal<typeof data, In>>();
	expectType<Equal<typeof event, MessageEvent>>();
});
client.once("reconnecting", (payload) => expectType<Equal<typeof payload, { attempt: number; delay: number }>>());
client.on("close", (event) => expectType<Equal<typeof event, CloseEvent>>());
expectType<Equal<ClientEvents<In>["message"]["data"], In>>();
// @ts-expect-error unknown event
client.on("nope", () => {});

expectType<Equal<ReturnType<typeof client.send>, boolean>>();
client.send({ type: "say", text: "hi" });
// @ts-expect-error wrong message type
client.send({ type: "chat", text: "hi" });
// @ts-expect-error wrong message type
void client.sendAsync(1);
const sent: Promise<void> = client.sendAsync({ type: "say", text: "" }, { signal: new AbortController().signal });
void sent;

// Without type arguments messages are `unknown`, not `any`.
new WebSocketClient("ws://x").on("message", ({ data }) => expectType<Equal<typeof data, unknown>>());

// With a schema the message type comes from the schema's output.
const Message = z.object({ at: z.string().transform((value) => new Date(value)) });
const checked = new WebSocketClient("ws://x", undefined, { codec: schemaCodec(Message) });
checked.on("message", ({ data }) => expectType<Equal<typeof data, { at: Date }>>());
checked.on("messageerror", ({ error, event }) => {
	expectType<Equal<typeof error, WebSocketClientError>>();
	expectType<Equal<typeof event, MessageEvent>>();
});
new WebSocketClient<{ at: Date }, Out>("ws://x", undefined, { codec: schemaCodec(Message) });
// @ts-expect-error the schema does not produce `In`
new WebSocketClient<In, Out>("ws://x", undefined, { codec: schemaCodec(Message) });

// The state narrows on `kind`.
const state: ConnectionState = client.state;
if (state.kind === "waiting") expectType<Equal<typeof state.delay, number>>();
if (state.kind === "closed") {
	expectType<Equal<typeof state.reason, "client" | "policy" | "exhausted" | "fatal">>();
	expectType<Equal<typeof state.error, WebSocketClientError | undefined>>();
}
// @ts-expect-error read-only
client.retryNumber = 0;
// @ts-expect-error `delay` only exists while waiting
void state.delay;

expectType<Equal<WebSocketClientError["code"], WebSocketClientErrorCode>>();
new WebSocketClientError("TIMEOUT", "x") satisfies Error;

// The `ws` class is accepted without a cast.
const impl: WebSocketConstructor = WS;
const options: WebSocketClientOptions<In, Out> = {
	WebSocketImpl: impl,
	backoff: constantBackoff(1000),
	reconnectPolicy: (event, attempt) => event.code < 4000 && attempt < 5,
};
void options;
// @ts-expect-error unknown option
const typo: WebSocketClientOptions = { maxQueSize: 1 };
void typo;

// The URL can come from a function.
new WebSocketClient(() => "ws://x");
const url: UrlProvider = async () => "ws://x";
expectType<Equal<WebSocketClient["url"], string>>();
new WebSocketClient<In, Out>(url, undefined, { codec: jsonCodec<In, Out>() });
// @ts-expect-error not a string
new WebSocketClient(async () => 1);

// Values beyond the DOM type, for implementations that support them (`ws`).
({ binaryType: "nodebuffer" }) satisfies WebSocketClientOptions;
({ binaryType: "blob" }) satisfies WebSocketClientOptions;
// @ts-expect-error not a string
({ binaryType: 1 }) satisfies WebSocketClientOptions;
