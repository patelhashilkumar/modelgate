/** Keeps answering when a provider fails, but only until the first token has been sent. */
import type { ChatRequest, Part, Provider } from "./providers/types.ts";

const TRIES = 2;
const FAILURES_TO_OPEN = 3;
const REST_MS = 30_000;
const MAX_DELAY_MS = 200;

/** Rests a provider that keeps failing, then lets one call through to see if it has recovered. */
export class Breaker {
	private readonly failures = new Map<string, number>();
	private readonly restUntil = new Map<string, number>();
	private readonly now: () => number;

	constructor(now: () => number = Date.now) {
		this.now = now;
	}

	isOpen(name: string): boolean {
		return (this.restUntil.get(name) ?? 0) > this.now();
	}

	/** True while the last rest has ended but no call has succeeded since. */
	isOnTrial(name: string): boolean {
		return this.restUntil.has(name) && !this.isOpen(name);
	}

	failed(name: string): void {
		const count = (this.failures.get(name) ?? 0) + 1;
		this.failures.set(name, count);
		if (count >= FAILURES_TO_OPEN || this.restUntil.has(name)) {
			this.restUntil.set(name, this.now() + REST_MS);
		}
	}

	succeeded(name: string): void {
		this.failures.delete(name);
		this.restUntil.delete(name);
	}
}

export type StartOptions = {
	timeoutMs: number;
	breaker: Breaker;
	signal: AbortSignal;
	sleep?: (ms: number) => Promise<void>;
	random?: () => number;
	/** Separates one demo visitor's broken provider from everyone else's. */
	scope?: string;
};

export type Started = {
	provider: Provider | null;
	parts: AsyncIterable<Part> | null;
	attempts: number;
	/** A provider that timed out may still have done the work. */
	sawTimeout: boolean;
};

async function* rejoin(first: Part, rest: AsyncIterator<Part>): AsyncGenerator<Part> {
	try {
		yield first;
		for (let next = await rest.next(); !next.done; next = await rest.next()) {
			yield next.value;
		}
	} finally {
		await rest.return?.();
	}
}

export async function start(
	providers: Array<Provider>,
	request: ChatRequest,
	options: StartOptions,
): Promise<Started> {
	const { timeoutMs, breaker, signal, scope = "", random = Math.random } = options;
	const sleep = options.sleep ?? ((ms: number) => scheduler.wait(ms));
	let attempts = 0;
	let sawTimeout = false;

	for (const provider of providers) {
		const name = `${scope}${provider.name}`;
		const tries = breaker.isOnTrial(name) ? 1 : TRIES;
		for (let attempt = 0; attempt < tries && !breaker.isOpen(name); attempt += 1) {
			if (attempt > 0) {
				await sleep(random() * MAX_DELAY_MS);
			}
			attempts += 1;
			const stop = new AbortController();
			const timer = setTimeout(() => {
				sawTimeout = true;
				stop.abort(new Error(`${provider.name} took too long`));
			}, timeoutMs);
			try {
				const answer = provider.call(request, AbortSignal.any([signal, stop.signal]));
				const parts = answer[Symbol.asyncIterator]();
				const first = await parts.next();
				if (first.done) {
					throw new Error(`${provider.name} sent an empty answer`);
				}
				breaker.succeeded(name);
				return { provider, parts: rejoin(first.value, parts), attempts, sawTimeout };
			} catch (error) {
				if (signal.aborted) {
					throw error;
				}
				breaker.failed(name);
			} finally {
				clearTimeout(timer);
			}
		}
	}
	return { provider: null, parts: null, attempts, sawTimeout };
}
