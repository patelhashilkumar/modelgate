/** Stand-in providers for tests, load tests and the public demo. They use no AI quota. */
import type { Provider } from "./types.ts";

export type FakeMode = "normal" | "broken" | "no-usage" | "slow" | "full-price";

const STEP_MS = 4;
const SLOW_STEP_MS = 60;

export function fake(name: string, mode: FakeMode, fullInput: number): Provider {
	return {
		name,
		model: "fake/small",
		async *call({ messages, max_tokens: maxTokens }, signal) {
			if (mode === "broken") {
				throw new Error(`${name} is switched off for this demo`);
			}
			const question = messages.at(-1)?.content.slice(0, 80) ?? "";
			const words = `This is a made-up answer to: ${question}`.split(" ").slice(0, maxTokens);
			for (const [i, word] of words.entries()) {
				await scheduler.wait(mode === "slow" ? SLOW_STEP_MS : STEP_MS, { signal });
				yield { text: i === 0 ? word : ` ${word}` };
			}
			if (mode === "full-price") {
				yield { usage: { input: fullInput, output: maxTokens } };
			} else if (mode !== "no-usage") {
				const input = messages.reduce((sum, { content }) => sum + content.split(" ").length, 0);
				yield { usage: { input, output: words.length } };
			}
		},
	};
}
