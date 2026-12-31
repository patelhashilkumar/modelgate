/** Repeats every measurement and saves it to results/: npm run results */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { cpus, platform } from "node:os";

const PORT = 5197;
const GATE = `http://localhost:${PORT}`;
const MOCK_PORT = 9911;
const CALLS = 200;
const shell = platform() === "win32";
const save = (name: string, report: object) => {
	writeFileSync(`results/${name}.json`, `${JSON.stringify(report, null, 2)}\n`);
	console.log(name, JSON.stringify(report).slice(0, 300));
};
const machine = `${cpus()[0]!.model.trim()}, ${platform()}, everything on one computer`;

// 1. Overspending
const bench = spawnSync(
	"npx",
	["vp", "test", "--config", "vitest.bench.config.ts", "--reporter=verbose"],
	{
		encoding: "utf8",
		shell,
	},
);
const line = /RESULT (\{.*\})/.exec(bench.stdout);
if (!line) {
	throw new Error(bench.stdout + bench.stderr);
}
save("overspend", JSON.parse(line[1]!));

// 2 and 3. Added delay and failover, against a stand-in for Groq that always answers the same way.
const answer = [
	`data: {"choices":[{"delta":{"content":"Hello"}}]}`,
	`data: {"choices":[],"usage":{"prompt_tokens":9,"completion_tokens":1}}`,
	"data: [DONE]",
].join("\n\n");
const mock = createServer((request, response) => {
	request.resume();
	request.on("end", () => {
		response.writeHead(200, { "content-type": "text/event-stream" });
		response.end(`${answer}\n\n`);
	});
}).listen(MOCK_PORT);
const server = spawn("npx", ["cf", "dev", "--mode", "bench", "--port", String(PORT)], {
	shell,
	stdio: "ignore",
});
const stop = () => {
	mock.close();
	if (shell) {
		spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"]);
	} else {
		server.kill();
	}
};
try {
	for (let i = 0; i < 60; i += 1) {
		if ((await fetch(`${GATE}/health`).catch(() => null))?.ok) {
			break;
		}
		await new Promise((done) => {
			setTimeout(done, 500);
		});
	}
	const post = (url: string, key: string, body: object, headers = {}) =>
		fetch(url, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${key}`, ...headers },
			body: JSON.stringify(body),
		});
	const messages = [{ role: "user", content: "Say hello" }];

	const made = await post(`${GATE}/admin/keys`, "local-bench-only", { rupees_a_month: 1000 });
	if (!made.ok) {
		throw new Error(`The local gateway did not make a key: HTTP ${made.status}`);
	}
	const { key }: any = await made.json();
	const time = async (url: string, body: object) => {
		const start = performance.now();
		const response = await post(url, key, body);
		await response.text();
		if (!response.ok) {
			throw new Error(`HTTP ${response.status}`);
		}
		return performance.now() - start;
	};
	const direct: Array<number> = [];
	const through: Array<number> = [];
	const empty: Array<number> = [];
	for (let i = 0; i < CALLS + 20; i += 1) {
		// Taking turns means a slow moment on the computer affects both the same way.
		const a = await time(`http://localhost:${MOCK_PORT}/v1/chat/completions`, { messages });
		const b = await time(`${GATE}/v1/chat/completions`, { model: "chat", messages, max_tokens: 5 });
		const start = performance.now();
		await (await fetch(`${GATE}/health`)).text();
		const c = performance.now() - start;
		if (i >= 20) {
			empty.push(c);
			direct.push(a);
			through.push(b);
		}
	}
	const at = (values: Array<number>, share: number) =>
		Number([...values].sort((x, y) => x - y)[Math.ceil(values.length * share) - 1]!.toFixed(1));
	const both = (share: number) => ({
		direct_ms: at(direct, share),
		empty_request_ms: at(empty, share),
		modelgate_ms: at(through, share),
		added_ms: Number((at(through, share) - at(direct, share)).toFixed(1)),
	});
	save("delay", {
		machine,
		note: "empty_request_ms is the local dev server answering /health, which does no work",
		calls: CALLS,
		median: both(0.5),
		p95: both(0.95),
	});

	const demo: any = await (await post(`${GATE}/demo/key`, "", { calls: 100 })).json();
	const statuses: Array<string> = [];
	for (let i = 0; i < 100; i += 1) {
		const response = await post(
			`${GATE}/v1/chat/completions`,
			demo.key,
			{ model: "fake/small", messages, max_tokens: 50 },
			{ "x-demo": "break-a" },
		);
		await response.text();
		statuses.push(response.ok ? response.headers.get("x-modelgate-provider")! : "failed");
	}
	save("failover", {
		requests: statuses.length,
		served_while_provider_a_was_down: statuses.filter((name) => name === "fake-b").length,
		failed: statuses.filter((name) => name === "failed").length,
	});
} finally {
	stop();
}

// 4. A cache that matches similar meaning. Off in ModelGate; this shows why.
const pairs: Array<{ a: string; b: string; same: boolean }> = readFileSync(
	"bench/similar.jsonl",
	"utf8",
)
	.trim()
	.split("\n")
	.map((row) => JSON.parse(row));
const MODEL = "all-minilm";
const embed = async (input: Array<string>): Promise<Array<Array<number>>> => {
	const response = await fetch("http://localhost:11434/api/embed", {
		method: "POST",
		body: JSON.stringify({ model: MODEL, input }),
	});
	if (!response.ok) {
		throw new Error(`Run "ollama pull ${MODEL}" first`);
	}
	const body: any = await response.json();
	return body.embeddings;
};
const [left, right] = [await embed(pairs.map(({ a }) => a)), await embed(pairs.map(({ b }) => b))];
const likeness = left.map((a, i) => a.reduce((sum, value, n) => sum + value * right[i]![n]!, 0));
save("similar-cache", {
	embedding_model: MODEL,
	pairs: "100 with the same meaning, 100 traps that need different answers",
	thresholds: [0.8, 0.85, 0.9, 0.95].map((threshold) => ({
		threshold,
		useful_hits_of_100: pairs.filter(({ same }, i) => same && likeness[i]! >= threshold).length,
		wrong_answers_of_100: pairs.filter(({ same }, i) => !same && likeness[i]! >= threshold).length,
	})),
	examples: pairs
		.map((pair, i) => ({ ...pair, likeness: Number(likeness[i]!.toFixed(3)) }))
		.filter(({ same }) => !same)
		.sort((a, b) => b.likeness - a.likeness)
		.slice(0, 5),
});
