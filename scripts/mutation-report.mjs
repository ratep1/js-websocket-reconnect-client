// Markdown summary of reports/mutation.json for the PR comment:
// node scripts/mutation-report.mjs <base commit>
// Lists only surviving mutants on lines the PR changes, so new code without a real test stands out.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import config from "../stryker.config.mjs";

if (!existsSync(config.jsonReporter.fileName)) {
	console.log("**Mutation score:** ❌ Stryker did not finish; see the log of the `mutation` job\n");
	process.exit();
}

const LIMIT = 20;
const { files } = JSON.parse(readFileSync(config.jsonReporter.fileName, "utf8"));

/** "file:line" of every line that differs from `base` in the checked-out files, which are the ones Stryker mutated. */
function changedLines(base) {
	const diff = execFileSync("git", ["diff", "--unified=0", "--no-ext-diff", base, "--", "src"], {
		encoding: "utf8",
	});
	const changed = new Set();
	let file;
	for (const line of diff.split("\n")) {
		if (line.startsWith("+++ ")) file = line.replace(/^\+\+\+ (b\/)?/, "");
		const hunk = line.match(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/);
		if (!hunk) continue;
		for (let i = 0; i < Number(hunk[2] ?? 1); i++) changed.add(`${file}:${Number(hunk[1]) + i}`);
	}
	return changed;
}
const [base] = process.argv.slice(2);
if (!base) throw new Error("Usage: mutation-report.mjs <base commit>");
const changed = changedLines(base);

const counts = { detected: 0, undetected: 0 };
const survivors = [];
for (const [file, { source, mutants }] of Object.entries(files)) {
	const lines = source.split("\n");
	for (const { status, location, mutatorName, replacement } of mutants) {
		if (status === "Killed" || status === "Timeout") counts.detected++;
		if (status !== "Survived" && status !== "NoCoverage") continue;
		counts.undetected++;
		const { line, column } = location.start;
		// A mutant can start above the change, such as a whole block that got one new statement.
		const end = location.end.line;
		let next = line;
		while (next <= end && !changed.has(`${file}:${next}`)) next++;
		if (next > end) continue;
		const text = lines[line - 1];
		const original = end === line ? text.slice(column - 1, location.end.column - 1) : text;
		survivors.push({
			file,
			line: end === line ? line : `${line}–${end}`,
			original,
			replacement: replacement ?? mutatorName,
			untested: status === "NoCoverage",
		});
	}
}

const code = (text) => {
	const short = text.replace(/\s+/g, " ").trim();
	return `\`${(short.length > 60 ? `${short.slice(0, 60)}…` : short).replaceAll("`", "'").replaceAll("|", "\\|") || " "}\``;
};

if (counts.detected + counts.undetected === 0) {
	console.log("**Mutation score:** ❌ no mutant was tested; see the log of the `mutation` job\n");
	process.exit();
}

const score = (100 * counts.detected) / (counts.detected + counts.undetected);
const { break: minimum } = config.thresholds;
// Rounded down, so a score just below the minimum does not read as the minimum.
const shown = (Math.floor(score * 10) / 10).toFixed(1);
const out = [
	`**Mutation score: ${shown} %** ${score < minimum ? "❌" : "✔"} (minimum ${minimum} %), whole project`,
	"",
];
if (survivors.length > 0) {
	out.push(
		`<details><summary>${survivors.length} possible bugs on the changed lines of this PR that no test would notice</summary>`,
		"",
		"| Line | Code | Changed to | |",
		"|---|---|---|---|",
		...survivors
			.slice(0, LIMIT)
			.map(
				(s) =>
					`| ${s.file}:${s.line} | ${code(s.original)} | ${code(s.replacement)} | ${s.untested ? "not run by any test" : ""} |`,
			),
		...(survivors.length > LIMIT
			? ["", `…and ${survivors.length - LIMIT} more in the \`mutation-report\` artifact.`]
			: []),
		"",
		"</details>",
		"",
	);
}
console.log(out.join("\n"));
