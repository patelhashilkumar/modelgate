import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: "e2e",
	retries: 2,
	use: {
		// Set PW_CHANNEL=chrome to use the installed browser instead of downloading one.
		channel: process.env.PW_CHANNEL,
		baseURL: process.env.BASE_URL ?? "https://modelgate.your-people.workers.dev",
		viewport: { width: 360, height: 740 },
	},
});
