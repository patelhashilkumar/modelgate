import { env, exports } from "cloudflare:workers";
import type { Context } from "hono";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import type { Settings } from "./config.ts";
import { FAKE_MODEL } from "./config.ts";
import { sha256, toHex } from "./hash.ts";
import { chat, maxCost, refuse } from "./proxy.ts";

export { BudgetLedger, DemoGate } from "./ledger.ts";

const VERSION = "1.0.0";
const MAX_BODY_BYTES = 65_536;
const DEMO_KEYS_A_DAY = 1000;
const DEMO_KEYS_A_VISITOR = 60;
const KEY = /^mg_(?:demo|live)_[0-9a-f]{36,48}$/;
/** Every call in the demo is the same size, so a budget "for 10 calls" fits exactly 10. */
export const DEMO_CALL = {
	messages: [{ role: "user" as const, content: "Say hello" }],
	max_tokens: 50,
};

const settings: Settings = Object.fromEntries(
	Object.entries(env).filter(([, value]) => typeof value === "string"),
);

/** Only a hash of the key names its ledger, so keys are never stored. */
async function ledgerFor(key: string) {
	const id = await sha256(key);
	return { id, stub: exports.BudgetLedger.getByName(id) };
}

async function signedIn(c: Context) {
	const key = c.req.header("authorization")?.replace(/^Bearer /, "") ?? "";
	if (!KEY.test(key)) {
		return null;
	}
	const { id, stub } = await ledgerFor(key);
	const account = await stub.account();
	return account && { id, stub, demo: account.demo };
}

const noKey = () =>
	refuse(401, "unknown_key", "Send a ModelGate key as 'Authorization: Bearer …'.");

const app = new Hono();

app.use("*", cors({ origin: "*", exposeHeaders: ["x-modelgate-provider", "x-modelgate-cache"] }));
app.use("*", async (c, next) => {
	if (c.req.path !== "/health") {
		const { success } = await env.VISITOR_LIMIT.limit({
			key: await sha256(c.req.header("cf-connecting-ip") ?? "unknown"),
		});
		if (!success) {
			return refuse(429, "slow_down", "Too many requests. Please wait a minute.");
		}
	}
	return next();
});

app.get("/health", () => Response.json({ version: VERSION }));

app.post("/demo/key", async (c) => {
	const parsed = z
		.object({ calls: z.number().int().min(1).max(100) })
		.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return refuse(400, "bad_request", "Send { calls: 1 to 100 }.");
	}
	const day = new Date().toISOString().slice(0, 10);
	const visitor = await sha256(`${day} ${c.req.header("cf-connecting-ip") ?? "unknown"}`);
	const gate = exports.DemoGate.getByName("demo");
	if (!(await gate.take(day, visitor, DEMO_KEYS_A_DAY, DEMO_KEYS_A_VISITOR))) {
		return refuse(
			429,
			"demo_full",
			"The demo has reached today's limit. It resets at 00:00 UTC (05:30 IST).",
		);
	}
	const key = `mg_demo_${toHex(crypto.getRandomValues(new Uint8Array(18)))}`;
	const limit = parsed.data.calls * maxCost([FAKE_MODEL], DEMO_CALL);
	await (await ledgerFor(key)).stub.open(limit, true);
	return Response.json({ key, limit });
});

/** Real keys. Exists only when the owner has set ADMIN_TOKEN. */
app.post("/admin/keys", async (c) => {
	const token = settings.ADMIN_TOKEN;
	if (
		!token ||
		(await sha256(c.req.header("authorization") ?? "")) !== (await sha256(`Bearer ${token}`))
	) {
		return c.notFound();
	}
	const parsed = z
		.object({ rupees_a_month: z.number().positive().max(100_000) })
		.safeParse(await c.req.json().catch(() => null));
	if (!parsed.success) {
		return refuse(400, "bad_request", "Send { rupees_a_month: number }.");
	}
	const key = `mg_live_${toHex(crypto.getRandomValues(new Uint8Array(24)))}`;
	const limit = Math.floor(parsed.data.rupees_a_month * 1_000_000);
	await (await ledgerFor(key)).stub.open(limit, false);
	return Response.json({ key, limit });
});

app.post("/v1/chat/completions", async (c) => {
	if (Number(c.req.header("content-length") ?? 0) > MAX_BODY_BYTES) {
		return refuse(413, "too_large", "The request is over 64 KB.");
	}
	const body = await c.req.arrayBuffer();
	if (body.byteLength > MAX_BODY_BYTES) {
		return refuse(413, "too_large", "The request is over 64 KB.");
	}
	const user = await signedIn(c);
	if (!user) {
		return noKey();
	}
	const request = new Request(c.req.raw.url, { method: "POST", headers: c.req.raw.headers, body });
	return chat(request, user.stub, user.id, user.demo, settings);
});

app.get("/v1/usage", async (c) => {
	const user = await signedIn(c);
	if (!user) {
		return noKey();
	}
	return Response.json({ balance: await user.stub.balance(), events: await user.stub.events() });
});

app.get("/v1/watch", async (c) => {
	const user = await signedIn(c);
	return user ? user.stub.fetch("https://ledger/watch") : noKey();
});

export default app;
