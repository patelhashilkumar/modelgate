/** Keeps answering when a provider fails, but only until the first token has been sent. */
import type { ChatRequest, Part, Provider } from "./providers/types.ts";
import { RequestRefused } from "./providers/types.ts";

const TRIES = 2;
const FAILURES_TO_OPEN = 3;
const REST_MS = 30_000;
const MAX_DELAY_MS = 200;
/** The longest silence allowed in the middle of an answer. */
const IDLE_MS = 30_000;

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
	idleMs?: number;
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
	/** Every provider that was asked refused the request itself. */
	isRefused: boolean;
};

/** Gives back the first part and the rest, and stops a provider that goes quiet in the middle. */
async function* rejoin(
	first: Part,
	rest: AsyncIterator<Part>,
	stop: AbortController,
	idleMs: number,
): AsyncGenerator<Part> {
	const nextInTime = async () => {
		const { promise, reject } = Promise.withResolvers<never>();
		const timer = setTimeout(() => {
			const error = new Error("the provider went quiet");
			stop.abort(error);
			reject(error);
		}, idleMs);
		try {
			return await Promise.race([rest.next(), promise]);
		} finally {
			clearTimeout(timer);
		}
	};

	try {
		yield first;
		for (let next = await nextInTime(); !next.done; next = await nextInTime()) {
			yield next.value;
		}
	} finally {
		// A provider that is stuck may never answer this, so it is not waited for.
		void rest.return?.()?.catch(() => null);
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
	let refusals = 0;
	let asked = 0;

	for (const provider of providers) {
		const name = `${scope}${provider.name}`;
		asked += breaker.isOpen(name) ? 0 : 1;
		const tries = breaker.isOnTrial(name) ? 1 : TRIES;
		let isRefused = false;
		for (let attempt = 0; attempt < tries && !breaker.isOpen(name) && !isRefused; attempt += 1) {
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
				return {
					provider,
					parts: rejoin(first.value, parts, stop, options.idleMs ?? IDLE_MS),
					attempts,
					sawTimeout,
					isRefused: false,
				};
			} catch (error) {
				if (signal.aborted) {
					throw error;
				}
				// A refused request goes straight to the next provider, which may accept it.
				// oxlint-disable-next-line @nkzw/no-instanceof -- the class is ours and never crosses a boundary
				isRefused = error instanceof RequestRefused;
				if (isRefused) {
					refusals += 1;
				} else {
					breaker.failed(name);
				}
			} finally {
				clearTimeout(timer);
			}
		}
	}
	return {
		provider: null,
		parts: null,
		attempts,
		sawTimeout,
		isRefused: asked > 0 && refusals === asked,
	};
}
