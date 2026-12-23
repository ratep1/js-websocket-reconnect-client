// Generates dist/index.d.cts from dist/index.d.ts.
//
// The CommonJS/UMD build exports the class itself (`module.exports = WebSocketClient`), with the
// runtime helpers as statics (`WebSocketClient.jsonCodec`, …). Its typings therefore use
// `export = WebSocketClient`, and the public types are exposed through a namespace merged with the
// class: `WebSocketClient.WebSocketClientOptions`, `WebSocketClient.ConnectionState<…>`, etc.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const source = readFileSync(resolve(dist, "index.d.ts"), "utf8");

if (!/^export default WebSocketClient;$/m.test(source)) {
	throw new Error("Unexpected dist/index.d.ts shape — update scripts/build-cjs-types.mjs");
}

// Exported types, interfaces and classes (other than the main class) get a namespace alias.
const declarations = [...source.matchAll(/^export declare (?:type|interface|class) (\w+)(<[^>]*>)?/gm)].map(
	([, name, generics = ""]) => ({ name, generics }),
);

let output = source
	.replace(/^export default WebSocketClient;\s*$/m, "")
	.replace(/^export \{[^}]*\}\s*$/gm, "")
	.replace(/^export declare /gm, "declare ");

// Rename the aliased declarations (`Foo` → `_Foo`) so the namespace can re-export them under their
// public names. Property names that equal a type name (`static readonly WebSocketClientError: …`)
// are left alone.
for (const { name } of declarations) {
	output = output.replace(new RegExp(`\\b${name}\\b(?!\\s*\\??:)`, "g"), `_${name}`);
}

const aliases = declarations.map(({ name, generics }) => {
	const params = generics
		? `<${generics
				.slice(1, -1)
				.split(",")
				.map((param) => param.trim().split(/\s|=/)[0])
				.join(", ")}>`
		: "";
	return `\texport type ${name}${generics} = _${name}${params};`;
});

output = `${output.trimEnd()}\n\ndeclare namespace WebSocketClient {\n${aliases.join("\n")}\n}\n\nexport = WebSocketClient;\n`;
writeFileSync(resolve(dist, "index.d.cts"), output);
console.log(`dist/index.d.cts written (${declarations.length} types)`);
