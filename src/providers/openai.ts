/** Groq, Gemini and Workers AI all speak OpenAI's format, so one adapter covers the three. */
import { z } from "zod";
import type { Part, Provider } from "./types.ts";

const chunkSchema = z.object({
	choices: z
		.array(z.object({ delta: z.object({ content: z.string().nullish() }).nullish() }))
		.nullish(),
	usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).nullish(),
});

/** Reads a server-sent event stream into text and token counts. */
export async function* openAiParts(body: ReadableStream<Uint8Array>): AsyncGenerator<Part> {
	const decoder = new TextDecoder();
	let rest = "";
	for await (const bytes of body) {
		rest += decoder.decode(bytes, { stream: true });
		const lines = rest.split("\n");
		rest = lines.pop() ?? "";
		for (const line of lines) {
			const data = line.startsWith("data:") ? line.slice(5).trim() : "";
			if (data === "" || data === "[DONE]") {
				continue;
			}
			const chunk = chunkSchema.parse(JSON.parse(data));
			const text = chunk.choices?.[0]?.delta?.content;
			if (text) {
				yield { text };
			}
			if (chunk.usage) {
				yield {
					usage: { input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens },
				};
			}
		}
	}
}

export function openAiProvider(options: {
	name: string;
	model: string;
	url: string;
	key: string;
}): Provider {
	return {
		name: options.name,
		model: options.model,
		async *call(request, signal) {
			const response = await fetch(`${options.url}/chat/completions`, {
				method: "POST",
				signal,
				headers: { "content-type": "application/json", authorization: `Bearer ${options.key}` },
				body: JSON.stringify({
					...request,
					model: options.model,
					stream: true,
					stream_options: { include_usage: true },
				}),
			});
			if (!response.ok || response.body === null) {
				await response.body?.cancel();
				throw new Error(`${options.name} answered HTTP ${response.status}`);
			}
			// oxlint-disable-next-line typescript/no-unsafe-assignment -- fetch does not say what its bytes are
			const body: ReadableStream<Uint8Array> = response.body;
			yield* openAiParts(body);
		},
	};
}
