import { resolve } from "node:path";
import { defineConfig } from "vite";

// Two builds (declarations are produced separately by `tsc` + API Extractor, see the build script):
// - default mode: ESM from src/index.ts (named + default exports);
// - `--mode legacy`: CJS + UMD from src/default.ts (default export only), so `require()` and the
//   UMD global return the class itself (helpers are statics on it).
export default defineConfig(({ mode }) => {
	const legacy = mode === "legacy";
	return {
		build: {
			lib: {
				entry: resolve(import.meta.dirname, legacy ? "src/default.ts" : "src/index.ts"),
				name: "WebSocketClient",
				formats: legacy ? ["cjs", "umd"] : ["es"],
				fileName: (format) => (format === "es" ? "index.esm.js" : format === "cjs" ? "index.cjs" : "index.umd.js"),
			},
			emptyOutDir: !legacy,
			sourcemap: true,
			minify: true,
			target: "es2020",
		},
	};
});
