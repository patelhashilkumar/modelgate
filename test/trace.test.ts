import { expect, it } from "vite-plus/test";
import { openAiParts } from "../src/providers/openai.ts";
import { toOtlp } from "../src/trace.ts";

it("describes a call in OTLP without any prompt or answer", () => {
	const body = toOtlp({
		id: "0123456789abcdef0123456789abcdef",
		at: 1_700_000_000_000,
		status: "ok",
		provider: "fake-b",
		model: "fake/small",
		inputTokens: 12,
		outputTokens: 34,
		cost: 567,
		ms: 89,
		attempts: 3,
	});
	const span = body.resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
	expect(span).toMatchObject({
		traceId: "0123456789abcdef0123456789abcdef",
		name: "chat fake/small",
		startTimeUnixNano: "1700000000000000000",
		endTimeUnixNano: "1700000000089000000",
		status: { code: 1 },
	});
	const keys = Object.fromEntries(span.attributes.map(({ key, value }) => [key, value]));
	expect(keys["gen_ai.request.model"]).toEqual({ stringValue: "fake/small" });
	expect(keys["gen_ai.usage.output_tokens"]).toEqual({ intValue: "34" });
	expect(keys["modelgate.cost.micro_rupees"]).toEqual({ intValue: "567" });
});

it("reads an OpenAI-style stream, even when it is cut in odd places", async () => {
	const wire =
		'data: {"choices":[{"delta":{"content":"नम"}}]}\n\ndata: {"choices":[{"delta":{"content":"स्ते"}}]}\n\n' +
		'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\ndata: [DONE]\n\n';
	const bytes = new TextEncoder().encode(wire);
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
			controller.close();
		},
	});
	const parts = [];
	for await (const part of openAiParts(body)) parts.push(part);
	expect(parts).toEqual([{ text: "नम" }, { text: "स्ते" }, { usage: { input: 3, output: 2 } }]);
});

async function readWire(wire: string) {
	const parts = [];
	for await (const part of openAiParts(new Response(wire).body!)) parts.push(part);
	return parts;
}

it("says when an answer was cut at max_tokens", async () => {
	expect(
		await readWire('data: {"choices":[{"delta":{"content":"a"},"finish_reason":"length"}]}\n\n'),
	).toEqual([{ text: "a" }, { finish: "length" }]);
});

it("does not take half an answer for a whole one", async () => {
	const start = 'data: {"choices":[{"delta":{"content":"half"}}]}\n\n';
	await expect(readWire(start)).rejects.toThrow("cut off");
	await expect(
		readWire(`${start}data: {"error":{"message":"overloaded"}}\n\ndata: [DONE]\n\n`),
	).rejects.toThrow("error");
});
