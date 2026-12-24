// The scripts behind the mutation job in CI, run in a small temporary repository.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

const scripts = resolve(import.meta.dirname, "../../scripts");
let cwd;
const git = (...args) =>
	execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], { cwd });
const write = (path, text) => {
	mkdirSync(dirname(join(cwd, path)), { recursive: true });
	writeFileSync(join(cwd, path), text);
};
const commit = (files) => {
	for (const [path, text] of Object.entries(files)) write(path, text);
	git("add", "-A");
	git("commit", "-qm", "test", "--no-verify");
};
const node = (script, ...args) =>
	execFileSync(process.execPath, [join(scripts, script), ...args], { cwd, encoding: "utf8" });

beforeEach(() => {
	cwd = mkdtempSync(join(tmpdir(), "mutation-"));
	git("init", "-q");
	commit({
		"README.md": "a",
		"yarn.lock": "a",
		"vitest.config.ts": "a",
		"package.json": "{}",
		"src/queue.ts": "one\ntwo\nthree\n",
		"src/__tests__/queue.test.ts": "a",
		"src/__tests__/helpers/MockWebSocket.ts": "a",
	});
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

describe("mutation-scope", () => {
	const scope = (...args) =>
		Object.fromEntries(
			node("mutation-scope.mjs", ...args)
				.trim()
				.split("\n")
				.map((line) => line.split("=")),
		);

	for (const [name, file, expected] of [
		["documentation", "README.md", { run: "false", reuses: true }],
		["source", "src/queue.ts", { run: "true", reuses: true }],
		["a test", "src/__tests__/queue.test.ts", { run: "true", reuses: true }],
		["a new file", "src/new.ts", { run: "true", reuses: true }],
		["a test helper", "src/__tests__/helpers/MockWebSocket.ts", { run: "true", reuses: false }],
		["configuration only", "vitest.config.ts", { run: "true", reuses: false }],
		["dependencies", "yarn.lock", { run: "true", reuses: false }],
		["the entry point", "src/default.ts", { run: "true", reuses: false }],
		["the workflow", ".github/workflows/ci.yml", { run: "true", reuses: true }],
	]) {
		it(`${name}: run ${expected.run}, ${expected.reuses ? "reuses" : "does not reuse"} earlier results`, () => {
			const before = scope();
			commit({ [file]: "changed" });
			const after = scope("HEAD^1");
			assert.equal(after.run, expected.run);
			assert.equal(after.key === before.key, expected.reuses);
		});
	}

	it("always runs without a base", () => {
		assert.equal(scope().run, "true");
	});
});

describe("mutation-report", () => {
	const mutant = (status, start = 1, end = start) => ({
		status,
		mutatorName: "Block",
		replacement: "{}",
		location: { start: { line: start, column: 1 }, end: { line: end, column: 4 } },
	});
	const report = (mutants) => {
		if (mutants) {
			const source = "one\nTWO\nthree\n";
			write("reports/mutation.json", JSON.stringify({ files: { "src/queue.ts": { source, mutants } } }));
		}
		return node("mutation-report.mjs", "HEAD^1");
	};
	beforeEach(() => commit({ "src/queue.ts": "one\nTWO\nthree\n" }));

	it("says so when Stryker did not finish", () => {
		assert.match(report(), /❌ Stryker did not finish/);
	});

	it("does not invent a score when no mutant was tested", () => {
		for (const mutants of [[], [mutant("Ignored"), mutant("RuntimeError")]]) {
			const text = report(mutants);
			assert.match(text, /❌ no mutant was tested/);
			assert.doesNotMatch(text, /NaN|✔/);
		}
	});

	it("rounds down, so a failing score never reads as the minimum", () => {
		const mutants = (killed, survived) => [
			...Array(killed).fill(mutant("Killed")),
			...Array(survived).fill(mutant("Survived")),
		];
		assert.match(report(mutants(2832, 501)), /84\.9 %\*\* ❌ \(minimum 85 %\)/);
		assert.match(report(mutants(85, 15)), /85\.0 %\*\* ✔/);
	});

	it("lists survivors on changed lines only, also those that span one", () => {
		const text = report([
			mutant("Killed", 2),
			mutant("Survived", 1),
			mutant("NoCoverage", 2),
			mutant("Survived", 1, 3),
		]);
		assert.match(text, /2 possible bugs on the changed lines of this PR/);
		assert.match(text, /src\/queue\.ts:2 \| `TWO` \| `{}` \| not run by any test/);
		assert.match(text, /src\/queue\.ts:1–3 /);
		assert.doesNotMatch(text, /src\/queue\.ts:1 /);
	});
});
