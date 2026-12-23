// Importing only `WebSocketClient` from the built ESM file must not pull in `schemaCodec`.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "temp", "treeshake");
mkdirSync(dir, { recursive: true });

async function bundle(names) {
	const entry = join(dir, "entry.js");
	writeFileSync(entry, `export { ${names} } from "../../dist/index.js";\n`);
	const lib = { entry, formats: ["es"], fileName: "out" };
	const result = await build({ root: dir, configFile: false, logLevel: "silent", build: { write: false, lib } });
	return [result].flat()[0].output[0].code;
}

const marker = "~standard";
assert.ok((await bundle("WebSocketClient, schemaCodec")).includes(marker), `"${marker}" no longer marks schemaCodec`);
assert.ok(!(await bundle("WebSocketClient")).includes(marker), "schemaCodec is not tree-shaken");
console.log("✓ schemaCodec is tree-shaken");
