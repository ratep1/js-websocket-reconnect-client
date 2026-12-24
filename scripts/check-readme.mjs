// Type-checks every ```typescript block in README.md against the built package, so the examples
// cannot drift from the API. Needs `yarn build` first.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "temp", "readme");
const readme = readFileSync(join(root, "README.md"), "utf8");

// Names a snippet may use without declaring them.
const context = {
	client: 'declare const client: import("js-websocket-reconnect-client").WebSocketClient;',
	message: "declare const message: unknown;",
	retryLater: "declare function retryLater(): void;",
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const blocks = [...readme.matchAll(/^```(?:typescript|ts)\n([\s\S]*?)^```$/gm)];
if (blocks.length === 0) throw new Error("No typescript blocks found in README.md");
for (const [index, block] of blocks.entries()) {
	const line = readme.slice(0, block.index).split("\n").length;
	const declared = Object.entries(context)
		.filter(([name]) => new RegExp(`\\b${name}\\b`).test(block[1]))
		.filter(([name]) => !new RegExp(`(?:const|let|function)\\s+${name}\\b`).test(block[1]))
		.map(([, declaration]) => declaration);
	writeFileSync(
		join(out, `snippet-${index + 1}-line-${line}.mts`),
		`${block[1]}\nexport {};\n${declared.join("\n")}\n`,
	);
}
writeFileSync(
	join(out, "tsconfig.json"),
	JSON.stringify({ extends: "../../test/types/tsconfig.json", include: ["*.mts"], exclude: [] }),
);

const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
const { status } = spawnSync(process.execPath, [tsc, "-p", out], { stdio: "inherit" });
if (status !== 0) process.exit(1);
console.log(`✓ ${blocks.length} README snippets type-check`);
