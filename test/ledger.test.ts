import { runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { Ledger, STUCK_MS } from "../src/ledger.ts";

const CALL = 1000;

/** A ledger on real Durable Object storage, with a clock the test controls. */
async function withLedger<T>(limit: number, run: (ledger: Ledger, clock: { now: number }) => T) {
	const stub = exports.BudgetLedger.getByName(crypto.randomUUID());
	return runInDurableObject(stub, (_object, state) => {
		const clock = { now: Date.parse("2026-12-31T10:00:00Z") };
		const ledger = new Ledger(state.storage.sql, () => clock.now);
		ledger.open(limit, true);
		return run(ledger, clock);
	});
}

describe("the promise", () => {
	it("accepts exactly 10 of 200 parallel requests on a budget for 10", async () => {
		const stub = exports.BudgetLedger.getByName(crypto.randomUUID());
		await stub.open(10 * CALL, true);
		const results = await Promise.all(
			Array.from({ length: 200 }, async (_, i) => {
				const result = await stub.reserve(`call-${i}`, CALL);
				if (result.ok) {
					// The model takes a moment, so all 200 overlap.
					await new Promise((done) => {
						setTimeout(done, 5);
					});
					await stub.settle(`call-${i}`, CALL);
				}
				return result.ok;
			}),
		);
		expect(results.filter(Boolean)).toHaveLength(10);
		expect(await stub.balance()).toEqual({ limit: 10 * CALL, spent: 10 * CALL, reserved: 0 });
	});

	it("never breaks the limit, whatever the order of events", async () => {
		const step = fc.oneof(
			fc.record({
				kind: fc.constant("reserve"),
				id: fc.nat(12),
				amount: fc.integer({ min: 1, max: 700 }),
			}),
			fc.record({
				kind: fc.constant("settle"),
				id: fc.nat(12),
				amount: fc.integer({ min: -50, max: 900 }),
			}),
			fc.record({ kind: fc.constant("settleUnknown"), id: fc.nat(12), amount: fc.constant(0) }),
			fc.record({
				kind: fc.constant("wait"),
				id: fc.nat(12),
				amount: fc.integer({ min: 0, max: 4 }),
			}),
			fc.record({ kind: fc.constant("expire"), id: fc.nat(12), amount: fc.constant(0) }),
		);
		await fc.assert(
			fc.asyncProperty(fc.array(step, { maxLength: 60 }), async (steps) => {
				await withLedger(1000, (ledger, clock) => {
					for (const { kind, id, amount } of steps) {
						if (kind === "reserve") ledger.reserve(`r${id}`, amount);
						if (kind === "settle") ledger.settle(`r${id}`, amount);
						if (kind === "settleUnknown") ledger.settle(`r${id}`, null);
						if (kind === "wait") clock.now += amount * 60_000;
						if (kind === "expire") ledger.expire();
						const { limit, spent, reserved } = ledger.balance();
						expect(spent + reserved).toBeLessThanOrEqual(limit);
						expect(spent).toBeGreaterThanOrEqual(0);
						expect(reserved).toBeGreaterThanOrEqual(0);
					}
				});
			}),
			{ numRuns: 150 },
		);
	});
});

describe("reserve and settle", () => {
	it("reserves once for the same request", async () => {
		await withLedger(5000, (ledger) => {
			expect(ledger.reserve("a", 1000)).toEqual({ ok: true });
			expect(ledger.reserve("a", 1000)).toEqual({ ok: true });
			expect(ledger.balance().reserved).toBe(1000);
		});
	});

	it("charges once when settled twice", async () => {
		await withLedger(5000, (ledger) => {
			ledger.reserve("a", 1000);
			ledger.settle("a", 300);
			ledger.settle("a", 900);
			expect(ledger.balance()).toEqual({ limit: 5000, spent: 300, reserved: 0 });
		});
	});

	it("does not let a finished request run again for free", async () => {
		await withLedger(5000, (ledger) => {
			ledger.reserve("a", 1000);
			ledger.settle("a", 300);
			expect(ledger.reserve("a", 1000).ok).toBe(false);
		});
	});

	it("releases what was not used", async () => {
		await withLedger(1000, (ledger) => {
			ledger.reserve("a", 1000);
			expect(ledger.reserve("b", 1)).toEqual({ ok: false, remaining: 0 });
			ledger.settle("a", 400);
			expect(ledger.reserve("b", 600)).toEqual({ ok: true });
		});
	});

	it("charges the full reservation when the cost is unknown", async () => {
		await withLedger(5000, (ledger) => {
			ledger.reserve("a", 1000);
			ledger.settle("a", null);
			expect(ledger.balance().spent).toBe(1000);
		});
	});

	it("never charges more than it reserved, or less than nothing", async () => {
		await withLedger(5000, (ledger) => {
			ledger.reserve("a", 1000);
			ledger.settle("a", 4000);
			ledger.reserve("b", 1000);
			ledger.settle("b", -10);
			expect(ledger.balance().spent).toBe(1000);
		});
	});

	it("ignores a settlement nobody reserved", async () => {
		await withLedger(5000, (ledger) => {
			ledger.settle("ghost", 500);
			expect(ledger.balance()).toEqual({ limit: 5000, spent: 0, reserved: 0 });
		});
	});

	it("refuses amounts that are not whole and positive", async () => {
		await withLedger(5000, (ledger) => {
			for (const bad of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
				expect(() => ledger.reserve("x", bad)).toThrow("whole");
			}
		});
	});
});

describe("time", () => {
	it("charges a stuck call in full after 5 minutes", async () => {
		await withLedger(5000, (ledger, clock) => {
			ledger.reserve("a", 1000);
			clock.now += STUCK_MS - 1;
			ledger.expire();
			expect(ledger.balance().reserved).toBe(1000);
			clock.now += 1;
			ledger.expire();
			expect(ledger.balance()).toEqual({ limit: 5000, spent: 1000, reserved: 0 });
			ledger.settle("a", 10);
			expect(ledger.balance().spent).toBe(1000);
		});
	});

	it("charges a call to the month it started in", async () => {
		await withLedger(1000, (ledger, clock) => {
			clock.now = Date.parse("2026-12-31T23:59:59Z");
			ledger.reserve("a", 1000);
			clock.now += 2000;
			expect(ledger.balance()).toEqual({ limit: 1000, spent: 0, reserved: 0 });
			expect(ledger.reserve("b", 1000)).toEqual({ ok: true });
			ledger.settle("a", 1000);
			expect(ledger.balance()).toEqual({ limit: 1000, spent: 0, reserved: 1000 });
		});
	});

	it("sets an alarm so stuck calls are charged without another request", async () => {
		const stub = exports.BudgetLedger.getByName(crypto.randomUUID());
		await stub.open(5000, true);
		await stub.reserve("a", 1000);
		const alarm = await runInDurableObject(stub, (_object, state) => state.storage.getAlarm());
		expect(alarm).toBeGreaterThan(Date.now());
		expect(alarm).toBeLessThanOrEqual(Date.now() + STUCK_MS + 1000);
	});
});

it("knows nothing about a key that was never opened", async () => {
	const stub = exports.BudgetLedger.getByName(crypto.randomUUID());
	expect(await stub.reserve("a", 1)).toEqual({ ok: false, remaining: 0, reason: "unknown_key" });
});
