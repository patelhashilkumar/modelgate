import workersLint from "@cloudflare/oxlint-config/vite-plus";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [react(), cloudflare()],
	fmt: {
		useTabs: true,
		ignorePatterns: ["**/*.md", "loader/**", "public/**", "**/*.html", "prices.json", "results/**"],
	},
	lint: {
		extends: [workersLint],
		env: workersLint.env,
		ignorePatterns: workersLint.ignorePatterns,
		options: { typeAware: true, typeCheck: true },
		overrides: [
			{
				// `import * as entrypoint` lets defineConfig infer the Worker's types.
				// cf only reads the entrypoint's path and doesn't load the module.
				files: ["cloudflare.config.ts"],
				rules: { "import/no-namespace": "off" },
			},
			{
				// Fund codes read better as AMFI writes them, and tests inspect loose JSON.
				files: ["test/**", "e2e/**", "scripts/**", "eval/**", "bench/**", "web/**"],
				rules: {
					curly: "off",
					"quality/no-chained-type-assertions": "off",
					"quality/no-array-filter-map": "off",
					"unicorn/consistent-function-scoping": "off",
					"typescript/no-unnecessary-type-assertion": "off",
					"import/no-namespace": "off",
					"quality/no-unknown-returns": "off",
					"unicorn/numeric-separators-style": "off",
					"quality/no-unsafe-dictionary-type": "off",
					"typescript/no-explicit-any": "off",
					"typescript/no-unsafe-assignment": "off",
					"typescript/no-unsafe-call": "off",
					"typescript/no-unsafe-member-access": "off",
					"typescript/no-unsafe-return": "off",
					"typescript/no-unsafe-type-assertion": "off",
					"typescript/no-unsafe-argument": "off",
					"no-console": "off",
					"typescript/no-non-null-assertion": "off",
					"no-await-in-loop": "off",
					"no-unsafe-optional-chaining": "off",
				},
			},
			{
				// Workers Logs captures console output from the Worker.
				files: ["src/**"],
				rules: {
					"no-console": ["error", { allow: ["log", "warn", "error"] }],
				},
			},
		],
	},
});
