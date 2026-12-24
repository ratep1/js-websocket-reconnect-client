// Decides what the mutation job in CI has to do, as `name=value` lines for $GITHUB_OUTPUT:
// node scripts/mutation-scope.mjs [base commit]
// - run: whether anything changed since the base that can affect the result (always without a base);
// - key: changes whenever the results of an earlier run must not be reused.
// Runs before the dependencies are installed.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

/** Can affect every mutant, and Stryker's incremental mode does not notice changes to them. */
const SHARED = [
	"yarn.lock",
	"tsconfig.json",
	"vitest.config.ts",
	"stryker.config.mjs",
	"src/index.ts",
	"src/default.ts",
	"src/test-setup.ts",
	"src/__tests__/helpers",
];
/** The rest of the source and tests, and what runs and reports the mutation tests. */
const OTHER = [
	"src",
	"package.json",
	"scripts/mutation-report.mjs",
	"scripts/mutation-scope.mjs",
	".github/workflows/ci.yml",
	".github/actions/setup",
];

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const [base] = process.argv.slice(2);
const run = !base || git("diff", "--name-only", base, "HEAD", "--", ...SHARED, ...OTHER) !== "";
const key = createHash("sha256")
	.update(git("ls-tree", "-r", "HEAD", "--", ...SHARED))
	.digest("hex");
console.log(`run=${run}\nkey=mutation-${key.slice(0, 16)}`);
