/** Which providers answer for each model name, in order of preference. */
import type { FakeMode } from "./providers/fake.ts";
import { fake } from "./providers/fake.ts";
import { openAiProvider } from "./providers/openai.ts";
import type { Provider } from "./providers/types.ts";

/** Everything here is optional. Without keys, only the fake providers exist. */
export type Settings = {
	GROQ_API_KEY?: string;
	GEMINI_API_KEY?: string;
	WORKERS_AI_TOKEN?: string;
	CLOUDFLARE_ACCOUNT_ID?: string;
	ADMIN_TOKEN?: string;
	OTLP_URL?: string;
	/** For benchmarks: sends "groq" calls to a local stand-in. */
	GROQ_URL?: string;
};

export const FAKE_MODEL = "fake/small";

const fakeModes = new Set<string>(["no-usage", "slow", "full-price"]);
const isFakeMode = (mode: string): mode is FakeMode => fakeModes.has(mode);

export function providersFor(
	model: string,
	settings: Settings,
	demo: string,
	fullInput: number,
): Array<Provider> {
	if (model === FAKE_MODEL) {
		// With a broken provider the other one still charges the full price, so that the budget fits the same 10 calls.
		const mode = isFakeMode(demo) ? demo : demo === "break-a" ? "full-price" : "normal";
		return [
			fake("fake-a", demo === "break-a" ? "broken" : mode, fullInput),
			fake("fake-b", mode, fullInput),
		];
	}
	if (model !== "chat") {
		return [];
	}
	const found: Array<Provider> = [];
	if (settings.GROQ_API_KEY) {
		found.push(
			openAiProvider({
				name: "groq",
				model: "openai/gpt-oss-20b",
				url: settings.GROQ_URL ?? "https://api.groq.com/openai/v1",
				key: settings.GROQ_API_KEY,
			}),
		);
	}
	if (settings.GEMINI_API_KEY) {
		found.push(
			openAiProvider({
				name: "gemini",
				model: "gemini-3.5-flash-lite",
				url: "https://generativelanguage.googleapis.com/v1beta/openai",
				key: settings.GEMINI_API_KEY,
			}),
		);
	}
	if (settings.WORKERS_AI_TOKEN && settings.CLOUDFLARE_ACCOUNT_ID) {
		found.push(
			openAiProvider({
				name: "workers-ai",
				model: "@cf/meta/llama-3.1-8b-instruct-fp8-fast",
				url: `https://api.cloudflare.com/client/v4/accounts/${settings.CLOUDFLARE_ACCOUNT_ID}/ai/v1`,
				key: settings.WORKERS_AI_TOKEN,
			}),
		);
	}
	return found;
}
