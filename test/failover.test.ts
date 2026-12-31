import { describe, expect, it, vi } from "vite-plus/test";
import { Breaker, start } from "../src/failover.ts";
import type { ChatRequest, Part, Provider } from "../src/providers/types.ts";
import { RequestRefused } from "../src/providers/types.ts";

const request: ChatRequest = { messages: [{ role: "user", content: "hi" }], max_tokens: 5 };

function provider(
	name: string,
	script: Array<Part | Error | "hang">,
	calls: Array<string> = [],
): Provider {
	return {
		name,
		model: `${name}-model`,
		async *call(_request, signal) {
			calls.push(name);
			for (const step of script) {
				if (step instanceof Error) throw step;
				if (step === "hang") {
					await new Promise((_, reject) => {
						signal.addEventListener("abort", () => reject(signal.reason));
					});
				} else {
					yield step;
				}
			}
		},
	};
}

const good: Array<Part> = [{ text: "ok" }, { usage: { input: 1, output: 1 } }];
const setup = () => ({
	timeoutMs: 20,
	breaker: new Breaker(() => clock.now),
	sleep: vi.fn(async () => {}),
	random: () => 0.5,
	signal: new AbortController().signal,
});
const clock = { now: 0 };

async function read(parts: AsyncIterable<Part>) {
	const all: Array<Part> = [];
	for await (const part of parts) all.push(part);
	return all;
}

describe("before the first token", () => {
	it("retries once after a random delay, then switches provider", async () => {
		const calls: Array<string> = [];
		const options = setup();
		const result = await start(
			[provider("a", [new Error("500")], calls), provider("b", good, calls)],
			request,
			options,
		);
		expect(calls).toEqual(["a", "a", "b"]);
		expect(options.sleep).toHaveBeenCalledTimes(1);
		expect(result.provider?.name).toBe("b");
		expect(result.attempts).toBe(3);
		expect(await read(result.parts!)).toEqual(good);
	});

	it("gives up on a provider that hangs", async () => {
		const result = await start([provider("a", ["hang"]), provider("b", good)], request, setup());
		expect(result.provider?.name).toBe("b");
		expect(result.sawTimeout).toBe(true);
	});

	it("reports when every provider fails", async () => {
		const result = await start(
			[provider("a", [new Error("x")]), provider("b", [new Error("y")])],
			request,
			setup(),
		);
		expect(result.provider).toBeNull();
		expect(result.attempts).toBe(4);
	});
});

it("never switches after the first token, so two answers are never mixed", async () => {
	const calls: Array<string> = [];
	const result = await start(
		[provider("a", [{ text: "Hel" }, new Error("cut")], calls), provider("b", good, calls)],
		request,
		setup(),
	);
	await expect(read(result.parts!)).rejects.toThrow("cut");
	expect(calls).toEqual(["a"]);
});

describe("circuit breaker", () => {
	it("rests a failing provider for 30 seconds, then tries it once", async () => {
		const calls: Array<string> = [];
		const options = setup();
		const providers = [provider("a", [new Error("down")], calls), provider("b", good, calls)];
		await start(providers, request, options);
		await start(providers, request, options);
		calls.length = 0;
		await start(providers, request, options);
		expect(calls).toEqual(["b"]);
		clock.now += 30_001;
		calls.length = 0;
		await start(providers, request, options);
		expect(calls).toEqual(["a", "b"]);
		calls.length = 0;
		await start(providers, request, options);
		expect(calls).toEqual(["b"]);
	});

	it("closes again after a success", () => {
		const breaker = new Breaker(() => clock.now);
		for (let i = 0; i < 3; i += 1) breaker.failed("a");
		expect(breaker.isOpen("a")).toBe(true);
		clock.now += 30_001;
		expect(breaker.isOpen("a")).toBe(false);
		breaker.succeeded("a");
		breaker.failed("a");
		expect(breaker.isOpen("a")).toBe(false);
	});
});

describe("a request that the provider refuses", () => {
	it("is not tried again and does not rest the provider for others", async () => {
		const calls: Array<string> = [];
		const options = setup();
		const bad = [new RequestRefused("400")];
		for (let i = 0; i < 5; i += 1) {
			const result = await start(
				[provider("a", bad, calls), provider("b", bad, calls)],
				request,
				options,
			);
			expect(result).toMatchObject({ provider: null, attempts: 2, isRefused: true });
		}
		const next = await start([provider("a", good)], request, options);
		expect(next.provider?.name).toBe("a");
	});

	it("still goes to the next provider", async () => {
		const result = await start(
			[provider("a", [new RequestRefused("413")]), provider("b", good)],
			request,
			setup(),
		);
		expect(result.provider?.name).toBe("b");
	});
});

it("stops a provider that goes quiet in the middle of its answer", async () => {
	const result = await start([provider("a", [{ text: "half" }, "hang"])], request, {
		...setup(),
		idleMs: 20,
	});
	await expect(read(result.parts!)).rejects.toThrow("quiet");
});
