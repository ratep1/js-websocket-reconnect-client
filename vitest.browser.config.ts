import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// Runs the built package in real browsers: `yarn build && yarn test:browser`.
// Needs the browsers once: `yarn playwright install chromium firefox webkit`.
export default defineConfig({
	test: {
		include: ["test/browser/**/*.test.ts"],
		globalSetup: ["./test/browser/server.ts"],
		browser: {
			enabled: true,
			headless: true,
			screenshotFailures: false,
			provider: playwright(),
			instances: [{ browser: "chromium" }, { browser: "firefox" }, { browser: "webkit" }],
		},
	},
});
