/** The same 200 parallel calls against a simple database counter and against ModelGate. */
import { env, exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";

const COST = 1000;
const LIMIT = 10 * COST;
const PARALLEL = 200;
const { NAIVE } = env as unknown as { NAIVE: D1Database };

const model = () => scheduler.wait(20);

/** What most apps do: read the total, call the model, then add the cost. */
async function simpleCounter(): Promise<boolean> {
	const row = await NAIVE.prepare("SELECT spent FROM budget").first<{ spent: number }>();
	if ((row?.spent ?? 0) + COST > LIMIT) {
		return false;
	}
	await model();
	await NAIVE.prepare("UPDATE budget SET spent = spent + ?").bind(COST).run();
	return true;
}

it("measures overspending", async () => {
	await NAIVE.exec("CREATE TABLE budget (spent INTEGER NOT NULL)");
	await NAIVE.exec("INSERT INTO budget VALUES (0)");
	const all = Array.from({ length: PARALLEL }, (_, i) => i);
	const simple = await Promise.all(all.map(() => simpleCounter()));
	const row = await NAIVE.prepare("SELECT spent FROM budget").first<{ spent: number }>();

	const ledger = exports.BudgetLedger.getByName("bench");
	await ledger.open(LIMIT, true);
	const strict = await Promise.all(
		all.map(async (i) => {
			const { ok } = await ledger.reserve(`call-${i}`, COST);
			if (ok) {
				await model();
				await ledger.settle(`call-${i}`, COST);
			}
			return ok;
		}),
	);
	const { spent } = await ledger.balance();
	const report = {
		parallel_calls: PARALLEL,
		budget_calls: LIMIT / COST,
		simple_counter: { accepted: simple.filter(Boolean).length, spent_calls: row!.spent / COST },
		modelgate: { accepted: strict.filter(Boolean).length, spent_calls: spent / COST },
	};
	console.log(`RESULT ${JSON.stringify(report)}`);
	expect(spent).toBeLessThanOrEqual(LIMIT);
});
