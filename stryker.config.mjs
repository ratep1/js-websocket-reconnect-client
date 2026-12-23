// Mutation testing (`yarn test:mutation`): changes the source in small ways and reports changes no
// test notices. Slow, so it runs weekly in CI and on demand, not on every PR.
export default {
	testRunner: "vitest",
	mutate: ["src/**/*.ts", "!src/**/__tests__/**", "!src/test-setup.ts", "!src/index.ts", "!src/default.ts"],
	reporters: ["clear-text", "progress", "html"],
	htmlReporter: { fileName: "reports/mutation.html" },
	clearTextReporter: { allowColor: false, reportTests: false, reportScoreTable: true },
	thresholds: { high: 90, low: 75, break: 75 },
	tempDirName: "temp/stryker",
	timeoutMS: 10_000,
};
