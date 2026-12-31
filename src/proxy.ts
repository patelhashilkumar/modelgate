/** One chat request: price it, reserve, call a provider, stream the answer, settle, trace. */
import { waitUntil } from "cloudflare:workers";
import { z } from "zod";
import { cacheKey } from "./cache.ts";
import type { Settings } from "./config.ts";
import { FAKE_MODEL, providersFor } from "./config.ts";
import { Breaker, start } from "./failover.ts";
import type { BudgetLedger, CallEvent } from "./ledger.ts";
import { price, rupees } from "./prices.ts";
import type { ChatRequest, Finish, Message, Part, Usage } from "./providers/types.ts";
import { sendTrace } from "./trace.ts";

const DEFAULT_MAX_TOKENS = 256;
const MOST_MAX_TOKENS = 4096;
const FIRST_TOKEN_TIMEOUT_MS = 15_000;
/** Chat templates add hidden tokens around the messages. These allowances are deliberately generous. */
const TEMPLATE_TOKENS = 100;
const TOKENS_PER_MESSAGE = 10;

const breaker = new Breaker();

const maxTokens = z.number().int().min(1).max(MOST_MAX_TOKENS);
/** Strict, so that an option this gateway does not pass on is refused and never silently dropped. */
const bodySchema = z.strictObject({
	model: z.string().min(1).max(100),
	messages: z
		.array(z.object({ role: z.enum(["system", "user", "assistant"]), content: z.string() }))
		.min(1)
		.max(100),
	max_tokens: maxTokens.optional(),
	/** OpenAI's newer name for the same thing. */
	max_completion_tokens: maxTokens.optional(),
	stream_options: z.object({}).loose().optional(),
	user: z.string().optional(),
	temperature: z.number().min(0).max(2).optional(),
	top_p: z.number().min(0).max(1).optional(),
	stop: z.union([z.string(), z.array(z.string()).max(4)]).optional(),
	seed: z.number().int().optional(),
	stream: z.boolean().default(false),
});

/** No tokenizer makes more tokens than there are bytes, so this can only be too high. */
export function toTokensUpperBound(messages: Array<Message>): number {
	const encoder = new TextEncoder();
	return messages.reduce(
		(sum, { content }) => sum + encoder.encode(content).length + TOKENS_PER_MESSAGE,
		TEMPLATE_TOKENS,
	);
}

/** The most this request can cost, whichever of these models ends up answering. */
export function maxCost(
	models: Array<string>,
	request: Pick<ChatRequest, "messages" | "max_tokens">,
): number {
	const input = toTokensUpperBound(request.messages);
	return Math.max(
		...models.map((model) => {
			const known = price(model);
			return known ? rupees(known, input, request.max_tokens) : Number.POSITIVE_INFINITY;
		}),
	);
}

export function refuse(
	status: number,
	code: string,
	message: string,
	extra: object = {},
): Response {
	return Response.json({ error: { message, type: "modelgate_error", code, ...extra } }, { status });
}

const requestId = () => crypto.randomUUID().replaceAll("-", "");

type Chunk = { delta: { role?: "assistant"; content?: string }; finish: Finish | null };

export async function chat(
	request: Request,
	ledger: DurableObjectStub<BudgetLedger>,
	scope: string,
	isDemo: boolean,
	settings: Settings,
): Promise<Response> {
	const parsed = bodySchema.safeParse(await request.json().catch(() => null));
	if (!parsed.success) {
		const issue = parsed.error.issues[0];
		return refuse(
			400,
			"bad_request",
			`${issue?.path.join(".") ?? "body"}: ${issue?.message ?? ""}`,
		);
	}
	const {
		model,
		stream,
		max_tokens: oldMost,
		max_completion_tokens: newerMost,
		stream_options: _streamOptions,
		user: _user,
		...rest
	} = parsed.data;
	const chatRequest = { ...rest, max_tokens: newerMost ?? oldMost ?? DEFAULT_MAX_TOKENS };
	if (isDemo && model === "chat") {
		return refuse(403, "demo_key", "Demo keys can only use fake/small.");
	}
	const demo = model === FAKE_MODEL ? (request.headers.get("x-demo") ?? "") : "";
	const providers = providersFor(model, settings, demo, toTokensUpperBound(chatRequest.messages));
	const models = providers.map((provider) => provider.model);
	if (models.length === 0 || models.some((name) => price(name) === null)) {
		return refuse(
			400,
			"model_not_priced",
			`There is no price for '${model}', so its cost cannot be limited.`,
		);
	}

	const id = requestId();
	const at = Date.now();
	const event = (more: Partial<CallEvent>): CallEvent => ({
		id,
		at,
		status: "ok",
		provider: "",
		model,
		inputTokens: 0,
		outputTokens: 0,
		cost: 0,
		ms: Date.now() - at,
		attempts: 0,
		...more,
	});

	const wantsCache = request.headers.get("x-cache") === "on";
	const hash = wantsCache ? await cacheKey(model, chatRequest) : "";
	const hit = wantsCache ? await ledger.getCached(hash) : null;
	const cache = wantsCache ? (hit === null ? "miss" : "hit") : "off";

	const most = maxCost(models, chatRequest);
	if (hit === null) {
		const reserved = await ledger.reserve(id, most, event({ status: "refused" }));
		if (!reserved.ok) {
			return refuse(
				429,
				"budget_exceeded",
				"This key's budget cannot cover the most this call could cost.",
				{
					remaining_micro_rupees: reserved.remaining,
					needed_micro_rupees: most,
				},
			);
		}
	}

	/** Runs once, whatever happens: a full answer, an error, or a client that hung up. */
	let settled = false;
	const finish = (result: Partial<CallEvent>, usage: Usage | null, answeredBy: string | null) => {
		if (settled) {
			return;
		}
		settled = true;
		const known = answeredBy === null ? null : price(answeredBy);
		const actual =
			result.cost ?? (usage && known ? rupees(known, usage.input, usage.output) : null);
		const done = event({
			...result,
			inputTokens: usage?.input ?? 0,
			outputTokens: usage?.output ?? 0,
			cost: Math.min(most, actual ?? most),
		});
		waitUntil(
			Promise.all([
				ledger.settle(id, hit === null ? actual : 0, done),
				sendTrace(done, settings.OTLP_URL),
			]),
		);
	};

	const abort = new AbortController();
	let parts: AsyncIterable<Part>;
	let provider = "cache";
	let answeredBy: string | null = null;
	let attempts = 0;
	if (hit === null) {
		const started = await start(providers, chatRequest, {
			timeoutMs: FIRST_TOKEN_TIMEOUT_MS,
			breaker,
			signal: abort.signal,
			scope: isDemo ? `${scope} ` : "",
		}).catch((error: unknown) => {
			finish({ status: "error" }, null, null);
			throw error;
		});
		attempts = started.attempts;
		if (started.provider === null || started.parts === null) {
			// A clean failure costs nothing. A timeout may have done the work, so it is charged in full.
			finish({ status: "error", attempts, ...(!started.sawTimeout && { cost: 0 }) }, null, null);
			return started.isRefused
				? refuse(400, "request_refused", "The provider did not accept this request.")
				: refuse(502, "all_providers_failed", "No provider could answer.");
		}
		parts = started.parts;
		provider = started.provider.name;
		answeredBy = started.provider.model;
	} else {
		parts = (async function* replay(): AsyncGenerator<Part> {
			yield { text: hit };
		})();
	}

	const headers = {
		"x-modelgate-request": id,
		"x-modelgate-provider": provider,
		"x-modelgate-cache": cache,
	};
	const good = { status: hit === null ? "ok" : "cached", provider, attempts } as const;
	const keep = (text: string) => {
		if (wantsCache && hit === null) {
			waitUntil(ledger.putCached(hash, text));
		}
	};
	const created = Math.floor(at / 1000);

	if (!stream) {
		let text = "";
		let usage: Usage | null = null;
		let reason: Finish = "stop";
		try {
			for await (const part of parts) {
				if ("text" in part) {
					text += part.text;
				} else if ("finish" in part) {
					reason = part.finish;
				} else {
					usage = part.usage;
				}
			}
		} catch {
			// Counts sent so far may be too low, so an unfinished answer is charged in full.
			finish({ status: "error", provider, attempts }, null, answeredBy);
			return refuse(502, "provider_stopped", "The provider stopped in the middle of its answer.");
		}
		finish({ ...good, ...(hit !== null && { cost: 0 }) }, usage, answeredBy);
		if (reason === "stop") {
			keep(text);
		}
		return Response.json(
			{
				id: `chatcmpl-${id}`,
				object: "chat.completion",
				created,
				model,
				choices: [
					{ index: 0, message: { role: "assistant", content: text }, finish_reason: reason },
				],
				usage: {
					prompt_tokens: usage?.input ?? 0,
					completion_tokens: usage?.output ?? 0,
					total_tokens: (usage?.input ?? 0) + (usage?.output ?? 0),
				},
			},
			{ headers },
		);
	}

	const encoder = new TextEncoder();
	const send = (data: object | string) =>
		encoder.encode(`data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`);
	const chunk = ({ delta, finish: reason }: Chunk) =>
		send({
			id: `chatcmpl-${id}`,
			object: "chat.completion.chunk",
			created,
			model,
			choices: [{ index: 0, delta, finish_reason: reason }],
		});
	const iterator = parts[Symbol.asyncIterator]();
	let text = "";
	let usage: Usage | null = null;
	let ending: Finish = "stop";
	const body = new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				const next = await iterator.next();
				if (next.done) {
					controller.enqueue(chunk({ delta: {}, finish: ending }));
					controller.enqueue(send("[DONE]"));
					controller.close();
					finish({ ...good, ...(hit !== null && { cost: 0 }) }, usage, answeredBy);
					if (ending === "stop") {
						keep(text);
					}
				} else if ("text" in next.value) {
					text += next.value.text;
					controller.enqueue(chunk({ delta: { content: next.value.text }, finish: null }));
				} else if ("finish" in next.value) {
					ending = next.value.finish;
					controller.enqueue(new Uint8Array());
				} else {
					usage = next.value.usage;
					controller.enqueue(new Uint8Array());
				}
			} catch {
				// The first token is already out, so switching provider would mix two answers.
				// Counts sent so far may be too low, so an unfinished answer is charged in full.
				finish({ status: "error", provider, attempts }, null, answeredBy);
				controller.enqueue(
					send({
						error: {
							message: "The provider stopped in the middle of its answer.",
							code: "provider_stopped",
						},
					}),
				);
				controller.close();
			}
		},
		cancel() {
			// Counts sent so far may be too low, so an unfinished answer is charged in full.
			finish({ status: "error", provider, attempts }, null, answeredBy);
			abort.abort(new Error("The client closed the connection"));
		},
	});
	return new Response(body, {
		headers: { ...headers, "content-type": "text/event-stream", "cache-control": "no-store" },
	});
}
