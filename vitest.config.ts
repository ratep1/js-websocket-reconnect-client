import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		globals: true,
		environment: "node",
		setupFiles: ["./src/test-setup.ts"],
		coverage: {
			provider: "v8",
			reporter: ["text", "json", "html", "lcov", "cobertura"],
			include: ["src/**/*.ts"],
			exclude: ["src/**/__tests__/**", "src/test-setup.ts"],
			thresholds: { statements: 90, branches: 85, functions: 90, lines: 90 },
		},
		include: ["src/**/__tests__/**/*.test.ts"],
	},
});
