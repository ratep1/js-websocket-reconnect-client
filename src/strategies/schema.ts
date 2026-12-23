import { WebSocketClientError } from "../errors.ts";
import { type Codec, jsonCodec } from "./codec.ts";

export interface StandardSchemaIssue {
	readonly message: string;
	readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

export type StandardSchemaResult<Output> =
	{ readonly value: Output; readonly issues?: undefined } | { readonly issues: ReadonlyArray<StandardSchemaIssue> };

/** The part of the Standard Schema spec (https://standardschema.dev) used here; zod, valibot and arktype implement it. */
export interface StandardSchema<Output = unknown> {
	readonly "~standard": {
		readonly version: 1;
		readonly vendor: string;
		readonly validate: (value: unknown) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
	};
}

function describe({ message, path }: StandardSchemaIssue): string {
	const keys = path?.map((part) => String(typeof part === "object" ? part.key : part));
	return keys?.length ? `${keys.join(".")}: ${message}` : message;
}

/**
 * Checks every incoming message against a Standard Schema (zod, valibot, arktype, …), so `In` is
 * what the server really sent. `message` delivers the schema's output, with its defaults and
 * transforms applied. A message that does not match is dropped and reported as `messageerror`.
 *
 * Outgoing messages are not validated: `Out` is only a compile-time type.
 * The schema must be synchronous, because waiting for one message could reorder the others.
 *
 * `codec` does the encoding and decoding around the check. Default: `jsonCodec()`, which passes
 * invalid JSON to the schema as a string.
 */
export function schemaCodec<In, Out = unknown>(
	schema: StandardSchema<In>,
	codec: Codec<unknown, Out> = jsonCodec<unknown, Out>(),
): Codec<In, Out> {
	return {
		encode: (data) => codec.encode(data),
		decode(data) {
			const result = schema["~standard"].validate(codec.decode(data));
			if ("then" in result) {
				result.then(undefined, () => {}); // its rejection is of no interest
				throw new WebSocketClientError("DECODE", "Asynchronous schemas are not supported");
			}
			if (result.issues) {
				throw new WebSocketClientError("DECODE", `Invalid message: ${result.issues.map(describe).join("; ")}`, {
					cause: result.issues,
				});
			}
			return result.value;
		},
	};
}
