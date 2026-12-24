// Adds the public types to dist/index.d.cts (written by tsdown).
//
// The CommonJS/UMD build exports the class itself (`module.exports = WebSocketClient`), so tsdown
// emits `export = WebSocketClient`. That form cannot carry named type exports, so this script
// exposes them through a namespace merged with the class: `WebSocketClient.WebSocketClientOptions`,
// `WebSocketClient.ConnectionState`, etc. The list of types is taken from the ESM typings, so it
// stays in sync with src/index.ts.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const esm = readFileSync(resolve(dist, "index.d.ts"), "utf8");
const cjsPath = resolve(dist, "index.d.cts");
let cjs = readFileSync(cjsPath, "utf8");

const fail = (message) => {
	throw new Error(`${message} — update scripts/build-cjs-types.mjs`);
};

if (cjs.match(/^export = /gm)?.length !== 1 || !/^export = WebSocketClient;\s*$/m.test(cjs)) {
	fail("dist/index.d.cts does not have exactly one export, `export = WebSocketClient`");
}
if (cjs.includes("declare namespace WebSocketClient")) fail("dist/index.d.cts already has the namespace");

// src/default.ts adds `schemaCodec` to the class at runtime, which tsdown cannot see: copy its
// declarations (the last ones before the export list) from the ESM typings.
const schemaTypes =
	esm.match(/^interface StandardSchemaIssue [\s\S]*^export declare function schemaCodec<.*;$/m)?.[0] ??
	fail("No schemaCodec declarations in dist/index.d.ts");
cjs = cjs.replace(/^export = /m, () => `${schemaTypes.replace(/^export declare/gm, "declare")}\nexport = `);

// `export { type Foo, type Bar, WebSocketClient as default, … }` in the ESM typings.
const exportList = esm.match(/^export \{([^}]*)\};?\s*$/m)?.[1] ?? fail("No export list in dist/index.d.ts");
const names = exportList
	.split(",")
	.map((item) => item.trim().match(/^type (\w+)$/)?.[1])
	.filter(Boolean);
// Classes exported as values are useful as types too (`catch (e) { e instanceof … }`).
for (const [, name] of esm.matchAll(/^export declare class (\w+)/gm)) {
	if (name !== "WebSocketClient") names.push(name);
}

const aliases = names.map((name) => {
	const header =
		cjs.match(new RegExp(`^(?:declare )?(?:type|interface|class) ${name}(<[^>]*>)?[\\s={]`, "m")) ??
		fail(`No declaration for ${name} in dist/index.d.cts`);
	const generics = header[1] ?? "";
	const params = generics
		? `<${generics
				.slice(1, -1)
				.split(",")
				.map((param) => param.trim().split(/\s|=/)[0])
				.join(", ")}>`
		: "";
	// A top-level alias under another name, because inside the namespace `Foo` refers to itself.
	return {
		outer: `type __${name}${generics} = ${name}${params};`,
		inner: `\texport type ${name}${generics} = __${name}${params};`,
	};
});

const namespace = [
	...aliases.map((alias) => alias.outer),
	"declare const __schemaCodec: typeof schemaCodec;",
	"declare namespace WebSocketClient {",
	...aliases.map((alias) => alias.inner),
	"\texport const schemaCodec: typeof __schemaCodec;",
	"}",
	"export = WebSocketClient;",
	"",
].join("\n");
writeFileSync(
	cjsPath,
	cjs.replace(/^export = WebSocketClient;\s*$/m, () => namespace),
);
console.log(`dist/index.d.cts: ${names.length} types added to the WebSocketClient namespace`);
