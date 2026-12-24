// Mutation testing (`yarn test:mutation`): changes the source in small ways and reports changes no
// test notices. CI runs it on PRs that change the source or its tests and adds the score to the PR comment.
import { declareValuePlugin, PluginKind } from "@stryker-mutator/api/plugin";

// `logger.warn(…)`, as a call or a whole statement: a log line is not behaviour worth a test.
const isLogCall = ({ node: { expression, ...rest } }) => {
	const node = rest.type === "ExpressionStatement" ? expression : rest;
	const callee = /^(Optional)?CallExpression$/.test(node.type) ? node.callee : undefined;
	const target = callee?.object; // `logger` or `this.options.logger`
	return (target?.property ?? target)?.name === "logger";
};

export const strykerPlugins = [
	declareValuePlugin(PluginKind.Ignore, "log-calls", {
		shouldIgnore: (path) => (isLogCall(path) ? "log output" : undefined),
	}),
];

export default {
	testRunner: "vitest",
	plugins: ["@stryker-mutator/*", import.meta.filename],
	ignorers: ["log-calls"],
	mutate: ["src/**/*.ts", "!src/**/__tests__/**", "!src/test-setup.ts", "!src/index.ts", "!src/default.ts"],
	reporters: ["clear-text", "progress", "html", "json"],
	jsonReporter: { fileName: "reports/mutation.json" },
	htmlReporter: { fileName: "reports/mutation.html" },
	clearTextReporter: { allowColor: false, reportTests: false, reportScoreTable: true },
	thresholds: { high: 90, low: 85, break: 85 },
	tempDirName: "temp/stryker",
	timeoutMS: 10_000,
};
