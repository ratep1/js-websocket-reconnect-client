// `yarn build:watch`: the release build again after every change in src/. `tsdown --watch` alone
// would leave out scripts/build-cjs-types.mjs, and with it the CommonJS typings of the release.
import { spawnSync } from "node:child_process";
import { watch } from "node:fs";

const build = () => spawnSync("yarn", ["build"], { stdio: "inherit", shell: process.platform === "win32" });
let timer;
watch("src", { recursive: true }, () => {
	clearTimeout(timer); // an editor may write a file in several steps
	timer = setTimeout(build, 100);
});
build();
