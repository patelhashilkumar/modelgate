import { runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vite-plus/test";
import { sha256 } from "../src/hash.ts";
import { price, rupees } from "../src/prices.ts";
import { maxCost, toTokensUpperBound } from "../src/proxy.ts";

const BASE = "https://modelgate.example";
type Extra = Record<string, unknown>;

async function newKey(calls = 10): Promise<{ key: string; limit: number }> {
	const response = await exports.default.fetch(`${BASE}/demo/key`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ calls }),
	});
	expect(response.status).toBe(200);
	return response.json();
}

function chat(
	key: string,
	extra: Extra = {},
	headers: Record<string, string> = {},
	signal?: AbortSignal,
) {
	return exports.default.fetch(`${BASE}/v1/chat/completions`, {
		method: "POST",
		headers: { "content-type": "application/json", authorization: `Bearer ${key}`, ...headers },
		body: JSON.stringify({
			model: "fake/small",
			messages: [{ role: "user", content: "Say hello" }],
			max_tokens: 50,
			...extra,
		}),
		signal,
	});
}

const usage = async (key: string): Promise<any> =>
	(
		await exports.default.fetch(`${BASE}/v1/usage`, { headers: { authorization: `Bearer ${key}` } })
	).json();

const error = async (response: Response) => ((await response.json()) as any).error;

describe("cost", () => {
	it("is worked out in whole micro-rupees, rounded up", () => {
		const fake = price("fake/small");
		expect(fake && rupees(fake, 1, 0)).toBe(Math.ceil(fake!.input));
		expect(Number.isInteger(rupees(price("openai/gpt-oss-20b")!, 7, 3))).toBe(true);
	});

	it("counts at least one token for each byte, so no text can cost more than reserved", () => {
		expect(toTokensUpperBound([{ role: "user", content: "नमस्ते" }])).toBeGreaterThanOrEqual(18);
	});

	it("covers the dearest provider that may answer", () => {
		const request = { messages: [{ role: "user" as const, content: "hi" }], max_tokens: 100 };
		const both = maxCost(["fake/small", "openai/gpt-oss-20b"], request);
		expect(both).toBe(
			Math.max(maxCost(["fake/small"], request), maxCost(["openai/gpt-oss-20b"], request)),
		);
	});
});

describe("chat completions", () => {
	it("answers in OpenAI's shape and charges the real cost", async () => {
		const { key, limit } = await newKey();
		const response = await chat(key);
		expect(response.status).toBe(200);
		const body: any = await response.json();
		expect(body).toMatchObject({
			object: "chat.completion",
			model: "fake/small",
			choices: [{ index: 0, message: { role: "assistant" }, finish_reason: "stop" }],
		});
		expect(body.choices[0].message.content).toContain("Say hello");
		const { balance } = await usage(key);
		const { prompt_tokens: input, completion_tokens: output } = body.usage;
		expect(balance).toEqual({
			limit,
			reserved: 0,
			spent: rupees(price("fake/small")!, input, output),
		});
	});

	it("streams server-sent events that end with [DONE]", async () => {
		const { key } = await newKey();
		const response = await chat(key, { stream: true });
		expect(response.headers.get("content-type")).toContain("text/event-stream");
		const lines = (await response.text()).split("\n\n").filter(Boolean);
		expect(lines.at(-1)).toBe("data: [DONE]");
		const text = lines
			.slice(0, -1)
			.map((line) => JSON.parse(line.slice(6)).choices[0]?.delta?.content ?? "")
			.join("");
		expect(text).toContain("Say hello");
		await vi.waitFor(async () => {
			expect((await usage(key)).balance).toMatchObject({ reserved: 0 });
		});
	});

	it.each(["full-price", "break-a"])(
		"never overspends with 200 parallel requests (%s)",
		async (demo) => {
			const { key, limit } = await newKey(10);
			const responses = await Promise.all(
				Array.from({ length: 200 }, (_, i) =>
					chat(
						key,
						{ messages: [{ role: "user", content: `Say hello ${i}` }], max_tokens: 50 },
						{ "x-demo": demo },
					),
				),
			);
			const accepted = responses.filter((response) => response.status === 200).length;
			expect(responses.filter((response) => response.status === 429)).toHaveLength(200 - accepted);
			await vi.waitFor(async () => {
				const { balance } = await usage(key);
				expect(balance.reserved).toBe(0);
				expect(balance.spent).toBeLessThanOrEqual(limit);
			});
			expect(accepted).toBeGreaterThanOrEqual(9);
			expect(accepted).toBeLessThanOrEqual(10);
		},
	);

	it("charges the full reservation when the provider gives no token count", async () => {
		const { key } = await newKey();
		await (await chat(key, {}, { "x-demo": "no-usage" })).text();
		const request = { messages: [{ role: "user" as const, content: "Say hello" }], max_tokens: 50 };
		expect((await usage(key)).balance.spent).toBe(maxCost(["fake/small"], request));
	});

	it("settles when the client closes the connection", async () => {
		const { key } = await newKey();
		const response = await chat(key, { stream: true }, { "x-demo": "slow" });
		const reader = response.body!.getReader();
		await reader.read();
		await reader.cancel();
		await vi.waitFor(async () => {
			const { balance } = await usage(key);
			expect(balance.reserved).toBe(0);
			expect(balance.spent).toBeGreaterThan(0);
		});
	});

	it("uses a set default when max_tokens is missing", async () => {
		const { key } = await newKey(100);
		await (await chat(key, { max_tokens: undefined }, { "x-demo": "no-usage" })).text();
		const request = {
			messages: [{ role: "user" as const, content: "Say hello" }],
			max_tokens: 256,
		};
		expect((await usage(key)).balance.spent).toBe(maxCost(["fake/small"], request));
	});
});

describe("refusals", () => {
	it("needs a known key", async () => {
		expect((await chat("nope")).status).toBe(401);
		expect((await exports.default.fetch(`${BASE}/v1/usage`)).status).toBe(401);
	});

	it("refuses a model with no price", async () => {
		const { key } = await newKey();
		const response = await chat(key, { model: "mystery-9000" });
		expect(response.status).toBe(400);
		expect((await error(response)).code).toBe("model_not_priced");
	});

	it("keeps demo keys on the fake models", async () => {
		const { key } = await newKey();
		const response = await chat(key, { model: "chat" });
		expect(response.status).toBe(403);
	});

	it("explains a used-up budget", async () => {
		const { key } = await newKey(1);
		const response = await chat(key, { max_tokens: 4000 });
		expect(response.status).toBe(429);
		expect(await error(response)).toMatchObject({ code: "budget_exceeded" });
	});

	it("refuses options it would have to drop, and takes the newer name for max_tokens", async () => {
		const { key } = await newKey();
		const refused = await chat(key, { tools: [] });
		expect(refused.status).toBe(400);
		expect((await error(refused)).message).toContain("tools");
		const over = await chat(key, { max_tokens: undefined, max_completion_tokens: 4000 });
		expect(over.status).toBe(429); // 4000 tokens do not fit this budget, so the number was used
	});

	it("leaves nothing stored for a made-up key", async () => {
		const madeUp = `mg_demo_${"a".repeat(36)}`;
		expect((await chat(madeUp)).status).toBe(401);
		const stub = exports.BudgetLedger.getByName(await sha256(madeUp));
		const tables = await runInDurableObject(stub, (_object, state) =>
			state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name = 'account'").toArray(),
		);
		expect(tables).toEqual([]);
	});

	it("limits the demo keys of one visitor, and of everyone", async () => {
		const gate = exports.DemoGate.getByName(crypto.randomUUID());
		const take = (visitor: string, day = "2027-01-01") => gate.take(day, visitor, 5, 2);
		expect([
			await take("a"),
			await take("a"),
			await take("a"),
			await take("b"),
			await take("c"),
		]).toEqual([true, true, false, true, true]);
		expect([await take("d"), await take("e")]).toEqual([true, false]);
		expect(await take("a", "2027-01-02")).toBe(true);
	});

	it("refuses bad and oversized requests", async () => {
		const { key } = await newKey();
		expect((await chat(key, { messages: [] })).status).toBe(400);
		expect((await chat(key, { max_tokens: 100_000 })).status).toBe(400);
		expect(
			(await chat(key, { messages: [{ role: "user", content: "x".repeat(70_000) }] })).status,
		).toBe(413);
	});
});

describe("privacy", () => {
	it("keeps no prompt or answer in the event log", async () => {
		const { key } = await newKey();
		await (await chat(key, { messages: [{ role: "user", content: "my secret plan" }] })).text();
		const report = await usage(key);
		expect(report.events).toHaveLength(1);
		expect(report.events[0]).toMatchObject({
			status: "ok",
			provider: "fake-a",
			model: "fake/small",
		});
		expect(JSON.stringify(report)).not.toContain("secret");
	});

	it("never shows one user another user's cached answer", async () => {
		const [first, second] = [await newKey(), await newKey()];
		const cached = { "x-cache": "on" };
		await (await chat(first.key, {}, cached)).text();
		const again = await chat(first.key, {}, cached);
		expect(again.headers.get("x-modelgate-cache")).toBe("hit");
		await again.text();
		const other = await chat(second.key, {}, cached);
		expect(other.headers.get("x-modelgate-cache")).toBe("miss");
		await other.text();
		const spent = (await usage(first.key)).balance.spent;
		expect((await usage(second.key)).balance.spent).toBe(spent);
	});

	it("caches only an identical request, and only when asked", async () => {
		const { key } = await newKey();
		const cached = { "x-cache": "on" };
		await (await chat(key, {}, cached)).text();
		for (const [extra, headers] of [
			[{ temperature: 0.5 }, cached],
			[{ max_tokens: 51 }, cached],
			[{}, {}],
		] as Array<[Extra, Record<string, string>]>) {
			const response = await chat(key, extra, headers);
			expect(response.headers.get("x-modelgate-cache")).not.toBe("hit");
			await response.text();
		}
	});
});

it("answers /health with the version only", async () => {
	const response = await exports.default.fetch(`${BASE}/health`);
	expect(await response.json()).toEqual({ version: "1.0.0" });
});
