/** Groq, Gemini and Workers AI all speak OpenAI's format, so one adapter covers the three. */
import { z } from "zod";
import type { Part, Provider } from "./types.ts";
import { RequestRefused } from "./types.ts";

/** These say something about the key, the time or the load, not about the request. */
const NOT_THE_REQUEST = new Set([401, 403, 404, 408, 429]);

const chunkSchema = z.object({
	choices: z
		.array(
			z.object({
				delta: z.object({ content: z.string().nullish() }).nullish(),
				finish_reason: z.string().nullish(),
			}),
		)
		.nullish(),
	error: z.unknown().optional(),
	usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).nullish(),
});

/** Reads a server-sent event stream into text and token counts. */
export async function* openAiParts(body: ReadableStream<Uint8Array>): AsyncGenerator<Part> {
	const decoder = new TextDecoder();
	let rest = "";
	let isFinished = false;
	for await (const bytes of body) {
		rest += decoder.decode(bytes, { stream: true });
		const lines = rest.split("\n");
		rest = lines.pop() ?? "";
		for (const line of lines) {
			const data = line.startsWith("data:") ? line.slice(5).trim() : "";
			if (data === "[DONE]") {
				isFinished = true;
			}
			if (data === "" || data === "[DONE]") {
				continue;
			}
			const chunk = chunkSchema.parse(JSON.parse(data));
			if (chunk.error !== undefined && chunk.error !== null) {
				throw new Error("the provider reported an error in the middle of its answer");
			}
			const text = chunk.choices?.[0]?.delta?.content;
			if (text) {
				yield { text };
			}
			const reason = chunk.choices?.[0]?.finish_reason;
			if (reason) {
				isFinished = true;
				yield {
					finish: reason === "length" || reason === "content_filter" ? reason : "stop",
				};
			}
			if (chunk.usage) {
				yield {
					usage: { input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens },
				};
			}
		}
	}
	if (!isFinished) {
		throw new Error("the answer was cut off");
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
				if (response.status < 500 && !NOT_THE_REQUEST.has(response.status)) {
					throw new RequestRefused(`${options.name} answered HTTP ${response.status}`);
				}
				throw new Error(`${options.name} answered HTTP ${response.status}`);
			}
			// oxlint-disable-next-line typescript/no-unsafe-assignment -- fetch does not say what its bytes are
			const body: ReadableStream<Uint8Array> = response.body;
			yield* openAiParts(body);
		},
	};
}
