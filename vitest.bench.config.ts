import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflareTest({ config: true, miniflare: { d1Databases: ["NAIVE"] } })],
	test: { silent: false, disableConsoleIntercept: true, include: ["bench/**/*.test.ts"] },
});
