/**
 * An exact cache. It lives inside each key's own Durable Object, so one user can never be given another
 * user's answer: there is no shared place to look.
 */
import { sha256 } from "./hash.ts";
import type { ChatRequest } from "./providers/types.ts";

export async function cacheKey(model: string, request: ChatRequest): Promise<string> {
	const { messages, max_tokens, temperature, top_p, stop, seed } = request;
	const text = JSON.stringify([
		model,
		messages.map(({ role, content }) => [role, content]),
		max_tokens,
		temperature ?? null,
		top_p ?? null,
		stop ?? null,
		seed ?? null,
	]);
	return sha256(text);
}
