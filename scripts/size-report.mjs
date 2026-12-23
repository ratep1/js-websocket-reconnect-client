// Markdown table comparing two `size-limit --json` files: node scripts/size-report.mjs base.json head.json
import { readFileSync } from "node:fs";

const read = (path) => {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return undefined; // the base may not build, or not have size-limit
	}
};
const [base, head] = process.argv.slice(2).map(read);
if (!head) throw new Error("No size data for this PR");

const kB = (bytes) => `${(bytes / 1000).toFixed(2)} kB`;
const rows = head.map(({ name, size, passed }) => {
	const before = base?.find((entry) => entry.name === name)?.size;
	const diff = before === undefined ? "–" : `${size >= before ? "+" : "−"}${Math.abs(size - before)} B`;
	return `| ${name} | ${before === undefined ? "–" : kB(before)} | ${kB(size)} | ${diff} | ${passed === false ? "❌" : "✔"} |`;
});
console.log(["| Bundle (brotli) | Base | PR | Change | Budget |", "|---|---|---|---|---|", ...rows, "", ""].join("\n"));
