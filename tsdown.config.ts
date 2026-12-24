import { defineConfig, type UserConfig } from "tsdown";

const shared = {
	platform: "neutral",
	target: "es2020",
	sourcemap: true,
	minify: true,
	tsconfig: "tsconfig.build.json",
} satisfies UserConfig;

// - ESM from src/index.ts (named + default exports);
// - CJS and UMD from src/default.ts (a single default export), so `require()` and the UMD global
//   return the class itself, with the helpers as statics.
export default defineConfig([
	{ ...shared, entry: { index: "src/index.ts" }, format: "esm", dts: true },
	{ ...shared, entry: { index: "src/default.ts" }, format: "cjs", dts: true, clean: false },
	{ ...shared, entry: { index: "src/default.ts" }, format: "umd", globalName: "WebSocketClient", clean: false },
]);
