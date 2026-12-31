/**
 * The promise: spent + reserved never passes the limit.
 *
 * One Durable Object holds one key's budget. Its SQL calls never wait, so each method runs from start to
 * end before the next request is looked at. Two requests cannot see the same free rupee.
 * All amounts are whole micro-rupees, never decimals.
 */
import { DurableObject } from "cloudflare:workers";

export const STUCK_MS = 5 * 60_000;
const KEEP_EVENTS = 200;
const KEEP_CACHED = 200;
const CACHE_MS = 60 * 60_000;
const WATCH_MS = 120_000;

export type Reservation =
	| { ok: true }
	| { ok: false; remaining: number; reason?: "unknown_key" | "already_done" };
export type Balance = { limit: number; spent: number; reserved: number };
export type CallEvent = {
	id: string;
	at: number;
	status: "ok" | "refused" | "error" | "cached";
	provider: string;
	model: string;
	inputTokens: number;
	outputTokens: number;
	cost: number;
	ms: number;
	attempts: number;
};

export class Ledger {
	private readonly sql: SqlStorage;
	private readonly now: () => number;

	private isOpen: boolean;

	constructor(sql: SqlStorage, now: () => number = Date.now) {
		this.sql = sql;
		this.now = now;
		// A made-up key must not leave anything behind, so the tables appear only when a key is opened.
		this.isOpen =
			sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'cached'").toArray().length > 0;
	}

	private month(): string {
		return new Date(this.now()).toISOString().slice(0, 7);
	}

	private one<T extends Record<string, SqlStorageValue>>(
		query: string,
		...values: Array<SqlStorageValue>
	): T | null {
		return this.isOpen ? (this.sql.exec<T>(query, ...values).toArray()[0] ?? null) : null;
	}

	/** Creates the account once. Opening it again changes nothing. */
	open(limit: number, demo: boolean): void {
		this.sql.exec(`
			CREATE TABLE IF NOT EXISTS account (id INTEGER PRIMARY KEY CHECK (id = 1), max INTEGER NOT NULL, demo INTEGER NOT NULL);
			CREATE TABLE IF NOT EXISTS months (month TEXT PRIMARY KEY, spent INTEGER NOT NULL, reserved INTEGER NOT NULL);
			CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, month TEXT NOT NULL, max INTEGER NOT NULL, at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
			CREATE TABLE IF NOT EXISTS events (n INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL);
			CREATE TABLE IF NOT EXISTS cached (hash TEXT PRIMARY KEY, body TEXT NOT NULL, at INTEGER NOT NULL);
		`);

		this.isOpen = true;
		if (!Number.isSafeInteger(limit) || limit <= 0) {
			throw new Error("The limit must be a whole, positive number of micro-rupees");
		}
		this.sql.exec("INSERT OR IGNORE INTO account VALUES (1, ?, ?)", limit, demo ? 1 : 0);
	}

	account(): { limit: number; demo: boolean } | null {
		const row = this.one<{ max: number; demo: number }>("SELECT max, demo FROM account");
		return row && { limit: row.max, demo: row.demo === 1 };
	}

	balance(): Balance {
		const limit = this.account()?.limit ?? 0;
		const month = this.one<{ spent: number; reserved: number }>(
			"SELECT spent, reserved FROM months WHERE month = ?",
			this.month(),
		);
		return { limit, spent: month?.spent ?? 0, reserved: month?.reserved ?? 0 };
	}

	reserve(requestId: string, max: number): Reservation {
		if (!Number.isSafeInteger(max) || max <= 0) {
			throw new Error("A reservation must be a whole, positive number of micro-rupees");
		}
		const { limit, spent, reserved } = this.balance();
		const remaining = Math.max(0, limit - spent - reserved);
		if (limit === 0) {
			return { ok: false, remaining: 0, reason: "unknown_key" };
		}
		const existing = this.one<{ done: number }>("SELECT done FROM calls WHERE id = ?", requestId);
		if (existing) {
			return existing.done ? { ok: false, remaining, reason: "already_done" } : { ok: true };
		}
		if (max > remaining) {
			return { ok: false, remaining };
		}
		const month = this.month();
		this.sql.exec(
			"INSERT INTO calls (id, month, max, at) VALUES (?, ?, ?, ?)",
			requestId,
			month,
			max,
			this.now(),
		);
		this.sql.exec(
			`INSERT INTO months VALUES (?1, 0, ?2)
			 ON CONFLICT(month) DO UPDATE SET reserved = reserved + ?2`,
			month,
			max,
		);
		return { ok: true };
	}

	/** Charges the real cost to the month the call started in. `null` means unknown: charge it all. */
	settle(requestId: string, actual: number | null): void {
		const call = this.one<{ month: string; max: number }>(
			"SELECT month, max FROM calls WHERE id = ? AND done = 0",
			requestId,
		);
		if (!call) {
			return;
		}
		const known = actual !== null && Number.isFinite(actual);
		const cost = known ? Math.min(call.max, Math.max(0, Math.ceil(actual))) : call.max;
		this.sql.exec("UPDATE calls SET done = 1 WHERE id = ?", requestId);
		this.sql.exec(
			"UPDATE months SET spent = spent + ?, reserved = reserved - ? WHERE month = ?",
			cost,
			call.max,
			call.month,
		);
	}

	/** Charges calls that never reported back in full, then forgets finished calls. */
	expire(): void {
		const before = this.now() - STUCK_MS;
		for (const { id } of this.sql
			.exec<{ id: string }>("SELECT id FROM calls WHERE done = 0 AND at <= ?", before)
			.toArray()) {
			this.settle(id, null);
		}
		this.sql.exec("DELETE FROM calls WHERE done = 1 AND at <= ?", before);
		this.sql.exec("DELETE FROM cached WHERE at <= ?", this.now() - CACHE_MS);
	}

	/** When the oldest open call becomes stuck, or null when none is open. */
	nextCheck(): number | null {
		const row = this.one<{ at: number | null }>("SELECT MIN(at) AS at FROM calls WHERE done = 0");
		const at = row?.at ?? null;
		return at === null ? null : at + STUCK_MS;
	}

	addEvent(event: CallEvent): void {
		this.sql.exec("INSERT INTO events (body) VALUES (?)", JSON.stringify(event));
		this.sql.exec("DELETE FROM events WHERE n <= (SELECT MAX(n) FROM events) - ?", KEEP_EVENTS);
	}

	events(): Array<CallEvent> {
		return this.sql
			.exec<{ body: string }>("SELECT body FROM events ORDER BY n DESC")
			.toArray()
			.map(({ body }) => {
				// oxlint-disable-next-line typescript/no-unsafe-assignment -- addEvent wrote this text
				const event: CallEvent = JSON.parse(body);
				return event;
			});
	}

	getCached(hash: string): string | null {
		return (
			this.one<{ body: string }>(
				"SELECT body FROM cached WHERE hash = ? AND at > ?",
				hash,
				this.now() - CACHE_MS,
			)?.body ?? null
		);
	}

	putCached(hash: string, body: string): void {
		this.sql.exec("INSERT OR REPLACE INTO cached VALUES (?, ?, ?)", hash, body, this.now());
		this.sql.exec(
			"DELETE FROM cached WHERE hash NOT IN (SELECT hash FROM cached ORDER BY at DESC LIMIT ?)",
			KEEP_CACHED,
		);
	}
}

export class BudgetLedger extends DurableObject {
	private readonly ledger: Ledger;
	private readonly watchers = new Set<ReadableStreamDefaultController<Uint8Array>>();

	constructor(state: DurableObjectState, env: Cloudflare.Env) {
		super(state, env);
		this.ledger = new Ledger(state.storage.sql);
	}

	open(limit: number, demo: boolean): void {
		this.ledger.open(limit, demo);
	}

	account() {
		return this.ledger.account();
	}

	balance(): Balance {
		return this.ledger.balance();
	}

	events(): Array<CallEvent> {
		return this.ledger.events();
	}

	getCached(hash: string): string | null {
		return this.ledger.getCached(hash);
	}

	putCached(hash: string, body: string): void {
		this.ledger.putCached(hash, body);
	}

	reserve(requestId: string, max: number, refusal?: CallEvent): Reservation {
		const result = this.ledger.reserve(requestId, max);
		if (result.ok) {
			void this.scheduleCheck();
		} else if (refusal) {
			this.ledger.addEvent(refusal);
		}
		this.tell();
		return result;
	}

	settle(requestId: string, actual: number | null, event?: CallEvent): void {
		this.ledger.settle(requestId, actual);
		if (event) {
			this.ledger.addEvent(event);
		}
		this.tell();
	}

	expire(): void {
		this.ledger.expire();
		this.tell();
	}

	override async alarm(): Promise<void> {
		this.expire();
		await this.scheduleCheck();
	}

	/** Server-sent events: the balance after every change. Ends after two minutes; the page reconnects. */
	override fetch(): Response {
		let mine: ReadableStreamDefaultController<Uint8Array> | null = null;
		const stop = () => {
			if (mine) {
				this.watchers.delete(mine);
			}
		};
		const body = new ReadableStream<Uint8Array>({
			start: (controller) => {
				mine = controller;
				this.watchers.add(controller);
				controller.enqueue(this.snapshot());
				setTimeout(() => {
					if (this.watchers.has(controller)) {
						stop();
						controller.close();
					}
				}, WATCH_MS);
			},
			cancel: stop,
		});
		return new Response(body, {
			headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
		});
	}

	private snapshot(): Uint8Array {
		const state = { balance: this.ledger.balance(), events: this.ledger.events().slice(0, 50) };
		return new TextEncoder().encode(`data: ${JSON.stringify(state)}\n\n`);
	}

	private tell(): void {
		if (this.watchers.size === 0) {
			return;
		}
		const update = this.snapshot();
		for (const watcher of this.watchers) {
			try {
				watcher.enqueue(update);
			} catch {
				this.watchers.delete(watcher);
			}
		}
	}

	private async scheduleCheck(): Promise<void> {
		const next = this.ledger.nextCheck();
		if (next !== null && (await this.ctx.storage.getAlarm()) === null) {
			await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 1000));
		}
	}
}

/** Counts demo keys for one day, in all and for each visitor, so nobody can use up the public demo. */
export class DemoGate extends DurableObject {
	take(day: string, visitor: string, max: number, maxEach: number): boolean {
		const { sql } = this.ctx.storage;
		sql.exec("CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, n INTEGER NOT NULL)");
		sql.exec("DELETE FROM days WHERE day < ?", day);
		const used = (name: string) =>
			sql.exec<{ n: number }>("SELECT n FROM days WHERE day = ?", name).toArray()[0]?.n ?? 0;
		const names = [day, `${day} ${visitor}`] as const;
		if (used(names[0]) >= max || used(names[1]) >= maxEach) {
			return false;
		}
		for (const name of names) {
			sql.exec("INSERT INTO days VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1", name);
		}
		return true;
	}
}
