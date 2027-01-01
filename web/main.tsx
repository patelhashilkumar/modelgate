import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import "@fontsource-variable/instrument-sans/wdth.css";
import "./style.css";
import { Flow } from "./flow.ts";
import type { Shot } from "./shots.ts";
import { isTooFast, readShot, TOO_FAST } from "./shots.ts";
import { Ledger, Overrun, Rise, Snippets, useSmoothScroll } from "./parts.tsx";

const CALLS = 10;
const PARALLEL = 200;
const RETRY_MS = 1500;
const SHOWN = 5;
const MORE = ["FundFacts", "OrderTuner", "BolSeva", "DemandOps", "InjectLab", "SignBridge"];

type CallEvent = {
	id: string;
	status: string;
	provider: string;
	cost: number;
	ms: number;
	attempts: number;
};
type State = {
	balance: { limit: number; spent: number; reserved: number };
	events: Array<CallEvent>;
};

const paise = (micro: number) => `${(micro / 10_000).toFixed(2)} p`;

/** Reads the live balance. EventSource cannot send a key, so this uses fetch. */
async function watch(key: string, signal: AbortSignal, onState: (state: State) => void) {
	const response = await fetch("/v1/watch", {
		headers: { authorization: `Bearer ${key}` },
		signal,
	});
	if (!response.ok) throw new Error("no balance");
	const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
	let rest = "";
	for (let next = await reader?.read(); next && !next.done; next = await reader?.read()) {
		const messages = (rest + next.value).split("\n\n");
		rest = messages.pop() ?? "";
		const last = messages.at(-1);
		if (last) {
			onState(JSON.parse(last.slice(6)));
		}
	}
}

function App() {
	useSmoothScroll();
	const [key, setKey] = useState("");
	const [state, setState] = useState<State | null>(null);
	const [shots, setShots] = useState<Array<Shot>>([]);
	const [broken, setBroken] = useState(false);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState("");
	const [isBlind, setIsBlind] = useState(false); // the live balance cannot be read
	const started = useRef(false);
	const canvas = useRef<HTMLCanvasElement>(null);
	const flow = useRef<Flow | null>(null);

	useEffect(() => {
		if (!canvas.current) return undefined;
		const picture = new Flow(canvas.current, PARALLEL, CALLS);
		flow.current = picture;
		return () => {
			picture.dispose();
			flow.current = null;
		};
	}, []);

	const fresh = useCallback(async () => {
		setShots([]);
		setProblem("");
		flow.current?.reset();
		setBusy(true); // the old key must not be used while the new one is on its way
		try {
			const response = await fetch("/demo/key", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ calls: CALLS }),
			});
			const body = await response.json();
			if (response.ok) {
				setState({ balance: { limit: body.limit, spent: 0, reserved: 0 }, events: [] });
				setKey(body.key);
			} else setProblem(body.error.message);
		} catch {
			setProblem("The demo key could not be made. Press “New key” to try again.");
		}
		setBusy(false);
	}, []);

	useEffect(() => {
		if (!started.current) {
			started.current = true;
			void fresh();
		}
	}, [fresh]);

	useEffect(() => {
		if (key === "") {
			return undefined;
		}
		const stop = new AbortController();
		const follow = async () => {
			while (!stop.signal.aborted) {
				if (!document.hidden) {
					await watch(key, stop.signal, (next) => {
						setState(next);
						setIsBlind(false);
					}).catch(() => stop.signal.aborted || setIsBlind(true));
				}
				await new Promise((done) => {
					setTimeout(done, RETRY_MS);
				});
			}
		};
		void follow();
		return () => stop.abort();
	}, [key]);

	const send = async (count: number) => {
		setBusy(true);
		setProblem("");
		setShots(Array.from({ length: count }, () => "waiting"));
		flow.current?.fire(count);
		await Promise.all(
			Array.from({ length: count }, async (_, i) => {
				const response = await fetch("/v1/chat/completions", {
					method: "POST",
					headers: {
						"content-type": "application/json",
						authorization: `Bearer ${key}`,
						"x-demo": broken ? "break-a" : "full-price",
					},
					body: JSON.stringify({
						model: "fake/small",
						messages: [{ role: "user", content: "Say hello" }],
						max_tokens: 50,
					}),
				}).catch(() => null);
				const body = (await response?.text().catch(() => "")) ?? "";
				const shot = readShot(response?.ok ?? false, body);
				if (isTooFast(body)) setProblem(TOO_FAST);
				flow.current?.settle(i, shot);
				setShots((old) => old.map((value, n) => (n === i ? shot : value)));
			}),
		);
		setBusy(false);
	};

	const { limit, spent, reserved } = state?.balance ?? { limit: 1, spent: 0, reserved: 0 };
	const count = (shot: Shot) => shots.filter((value) => value === shot).length;
	const answers = (state?.events ?? []).filter((event) => event.status !== "refused");
	const share = (value: number) => `${(value / limit) * 100}%`;
	const finished = shots.length > 0 && !busy;

	const address = `${location.origin}/v1`;
	const code = [
		{
			name: "Python",
			code: `from openai import OpenAI

client = OpenAI(
    base_url="${address}",  # modelgate
    api_key="${key || "YOUR_KEY"}",
)
answer = client.chat.completions.create(
    model="fake/small",
    messages=[{"role": "user", "content": "Say hello"}],
    max_tokens=50,
)`,
		},
		{
			name: "JavaScript",
			code: `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${address}", // modelgate
  apiKey: "${key || "YOUR_KEY"}",
});
const answer = await client.chat.completions.create({
  model: "fake/small",
  messages: [{ role: "user", content: "Say hello" }],
  max_tokens: 50,
});`,
		},
		{
			name: "curl",
			code: `curl ${address}/chat/completions \\
  -H "authorization: Bearer ${key || "YOUR_KEY"}" \\
  -H "content-type: application/json" \\
  -d '{"model":"fake/small","messages":[{"role":"user","content":"Say hello"}],"max_tokens":50}'`,
		},
	];

	return (
		<>
			<header className="top">
				<a className="brand" href="/">
					<img src="/favicon.svg" alt="" width="26" height="26" />
					ModelGate
				</a>
				<nav aria-label="Page">
					<a href="#why">Why</a>
					<a href="#how">How it works</a>
					<a href="#use">Use it</a>
					<a href="https://github.com/patelhashilkumar/modelgate">GitHub</a>
				</nav>
			</header>
			<main>
				<section className="hero">
					<h1>A budget no AI app can overspend</h1>
					<p>
						ModelGate sits in front of AI models and holds each key to an exact limit, even when
						hundreds of requests arrive at the same moment. Try to break it.
					</p>
				</section>

				<section className="demo" aria-label="Demo">
					<div className="bar">
						<button
							type="button"
							className="fire"
							disabled={busy || key === ""}
							onClick={() => void send(PARALLEL)}
						>
							Fire {PARALLEL} requests at once
						</button>
						<button
							type="button"
							className="plain"
							disabled={busy || key === ""}
							onClick={() => void send(1)}
						>
							Send one
						</button>
						<button type="button" className="plain" disabled={busy} onClick={() => void fresh()}>
							New key
						</button>
						<label>
							<input
								type="checkbox"
								checked={broken}
								onChange={(event) => setBroken(event.target.checked)}
							/>
							Break provider A
						</label>
					</div>
					<div className="stage">
						<canvas ref={canvas} aria-hidden="true" />
						<p className="tag asked">{PARALLEL} requests</p>
						<p className="tag limit">The limit</p>
						<p className="tag answered">Room for {CALLS}</p>
					</div>
					<div className="result">
						<p
							className={
								finished && spent <= limit && count("error") === 0 ? "verdict good" : "verdict"
							}
							role="status"
						>
							{problem ||
								(busy
									? "Sending…"
									: finished
										? `${count("ok")} answered, ${count("no")} refused${count("error") > 0 ? `, ${count("error")} failed` : ""}. ${isBlind ? "The live balance cannot be read right now." : `Spent ${paise(spent)} of ${paise(limit)}.`}`
										: `This key can afford exactly ${CALLS} calls.`)}
						</p>
						<div>
							<div
								className="meter"
								role="img"
								aria-label={`${paise(spent)} spent and ${paise(reserved)} held, of ${paise(limit)}`}
							>
								<i className="spent" style={{ width: share(spent) }} />
								<i className="held" style={{ width: share(reserved) }} />
							</div>
							<p className="figures">
								<span>Spent {paise(spent)}</span>
								<span>Held {paise(reserved)}</span>
								<span>Left {paise(limit - spent - reserved)}</span>
							</p>
						</div>
					</div>
					{answers.length > 0 && (
						<div className="scroll">
							<table aria-label="Who answered your calls">
								<thead>
									<tr>
										<th>Provider</th>
										<th>Result</th>
										<th>Tries</th>
										<th>Cost</th>
										<th>Time</th>
									</tr>
								</thead>
								<tbody>
									<AnimatePresence initial={false}>
										{answers.slice(0, SHOWN).map((event) => (
											<motion.tr
												key={event.id}
												initial={{ opacity: 0 }}
												animate={{ opacity: 1 }}
												transition={{ duration: 0.3 }}
											>
												<td>{event.provider || "none"}</td>
												<td>{event.status}</td>
												<td>{event.attempts}</td>
												<td>{paise(event.cost)}</td>
												<td>{event.ms} ms</td>
											</motion.tr>
										))}
									</AnimatePresence>
								</tbody>
							</table>
						</div>
					)}
				</section>

				<section className="why" id="why">
					<Rise className="intro">
						<h2>Counting afterwards is always too late</h2>
						<p>
							Most budgets add up the cost when a call has finished. Two hundred calls that start
							together all see money left, so all of them go through.
						</p>
					</Rise>
					<Overrun />
					<p className="soft">
						Calls accepted, of 200 sent at once, on a budget for 10. Measured on a laptop, with the
						same test for both.
					</p>
				</section>

				<section className="how" id="how">
					<Rise className="intro">
						<h2>It holds the money before it makes the call</h2>
						<p>
							Each key has its own small database that handles one request at a time, strictly in
							order.
						</p>
					</Rise>
					<Ledger />
				</section>

				<section className="down">
					<Rise>
						<h2>One provider down? Nobody notices</h2>
						<p>
							If a provider fails before its first word, the next one takes over. With provider A
							switched off, 100 of 100 requests were still answered.
						</p>
						<p>Tick “Break provider A” in the demo, send one, and see who answers.</p>
					</Rise>
					<svg
						viewBox="0 0 460 260"
						role="img"
						aria-label="A request tries provider A, which fails, and then goes to provider B, which answers"
					>
						<path className="try" d="M128 130C200 130 200 58 282 58" />
						<path className="works" pathLength="1" d="M128 130C200 130 200 202 282 202" />
						<rect x="8" y="98" width="120" height="64" rx="14" />
						<rect x="282" y="26" width="170" height="64" rx="14" className="broken" />
						<rect x="282" y="170" width="170" height="64" rx="14" className="fine" />
						<text x="68" y="136">
							Your call
						</text>
						<text x="367" y="64">
							Provider A, down
						</text>
						<text x="367" y="208" className="white">
							Provider B answers
						</text>
					</svg>
				</section>

				<section className="use" id="use">
					<Rise className="intro">
						<h2>Change one address in your code</h2>
						<p>
							It speaks the OpenAI format, so the libraries you have keep working. The key below is
							your own demo key.
						</p>
					</Rise>
					<Snippets list={code} />
				</section>

				<section className="cost">
					<h2>What you give up</h2>
					<dl>
						<div>
							<dt>Some calls that would have fitted are refused</dt>
							<dd>
								It holds the worst case, so a key with little left is refused even if the answer
								would have been short.
							</dd>
						</div>
						<div>
							<dt>Hanging up costs the full amount</dt>
							<dd>
								If you close the connection halfway, the real cost never arrives, and everything
								that was held is charged.
							</dd>
						</div>
						<div>
							<dt>It is not for production as it stands</dt>
							<dd>Use a ready-made gateway, unless a strict budget is what you need.</dd>
						</div>
					</dl>
				</section>
			</main>
			<footer>
				<p>
					This demo uses made-up models and notional prices, so nothing is billed. Prompts and
					answers are not stored.
				</p>
				<p>
					<a href="https://github.com/patelhashilkumar/modelgate">Source code and results</a>
				</p>
				<nav className="more" aria-label="More projects">
					<span>More projects</span>
					{MORE.map((name) => (
						<a key={name} href={`https://${name.toLowerCase()}.your-people.workers.dev`}>
							{name}
						</a>
					))}
				</nav>
			</footer>
		</>
	);
}

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(
		<StrictMode>
			<MotionConfig reducedMotion="user">
				<App />
			</MotionConfig>
		</StrictMode>,
	);
}
