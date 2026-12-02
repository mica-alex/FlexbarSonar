import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import terser from "@rollup/plugin-terser";
import json from "@rollup/plugin-json";
import path from "node:path";
import url from "node:url";
import fs from "node:fs";
import { glob } from "glob";

const isWatching = !!process.env.ROLLUP_WATCH;
const flexPlugin = "com.micatechnologies.flexbarsonar.plugin";

/** @type {import('rollup').RollupOptions} */
export default {
	input: "src/plugin.js",
	output: {
		file: `${flexPlugin}/backend/plugin.cjs`,
		format: "cjs",
		sourcemap: isWatching,
		sourcemapPathTransform: (relativeSourcePath, sourcemapPath) =>
			url.pathToFileURL(path.resolve(path.dirname(sourcemapPath), relativeSourcePath)).href,
	},
	plugins: [
		json(),
		{
			name: "watch-externals",
			buildStart() {
				this.addWatchFile(`${flexPlugin}/manifest.json`);
				for (const file of glob.sync(`${flexPlugin}/ui/*.vue`)) this.addWatchFile(file);
			},
		},
		nodeResolve({ browser: false, exportConditions: ["node"], preferBuiltins: true }),
		commonjs(),
		!isWatching && terser(),
		{
			// The backend has no native modules; FlexDesigner still expects this file.
			name: "backend-package-json",
			writeBundle() {
				const pkg = { name: "plugin-backend", version: "1.0.0", private: true };
				fs.writeFileSync(path.join(flexPlugin, "backend", "package.json"), JSON.stringify(pkg, null, 2));
			},
		},
	],
	external: ["fs", "path", "os", "util", "http", "https", /^node:/],
};
