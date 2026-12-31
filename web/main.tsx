import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/saira/wdth.css";
import "./style.css";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import type { Gate } from "./gate.ts";
import {
	Count,
	Crowd,
	Decode,
	Magnet,
	Plate,
	Purse,
	Queue,
	Rise,
	useSmoothScroll,
} from "./moving.tsx";

const CALLS = 10;
const PARALLEL = 200;
const RETRY_MS = 1500;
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
type Shot = "waiting" | "ok" | "no" | "error";

const paise = (micro: number) => `${(micro / 10_000).toFixed(2)} p`;

/** Reads the live balance. EventSource cannot send a key, so this uses fetch. */
async function watch(key: string, signal: AbortSignal, onState: (state: State) => void) {
	const response = await fetch("/v1/watch", {
		headers: { authorization: `Bearer ${key}` },
		signal,
	});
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
	const [isFlat, setIsFlat] = useState(false);
	const started = useRef(false);
	const stage = useRef<HTMLDivElement>(null);
	const gate = useRef<Gate | null>(null);

	useEffect(() => {
		let isGone = false;
		void import("./gate.ts")
			.then((scene) => {
				if (!isGone && stage.current) gate.current = new scene.Gate(stage.current);
			})
			// Without 3D graphics, a flat grid of dots shows the same thing.
			.catch(() => setIsFlat(true));
		return () => {
			isGone = true;
			gate.current?.dispose();
			gate.current = null;
		};
	}, []);

	const fresh = useCallback(async () => {
		setShots([]);
		setProblem("");
		gate.current?.reset();
		const response = await fetch("/demo/key", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ calls: CALLS }),
		});
		const body = await response.json();
		if (!response.ok) {
			setProblem(body.error.message);
			return "";
		}
		setState({ balance: { limit: body.limit, spent: 0, reserved: 0 }, events: [] });
		setKey(body.key);
		return body.key as string;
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
					await watch(key, stop.signal, setState).catch(() => null);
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
		gate.current?.fire(count);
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
				await response?.text().catch(() => "");
				const shot: Shot = response?.ok ? "ok" : response?.status === 429 ? "no" : "error";
				gate.current?.settle(i, shot);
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

	return (
		<>
			<main>
				<section className="demo" aria-label="Demo">
					<div className="stage" ref={stage} aria-hidden="true" />
					<header className="top">
						<a className="brand" href="/">
							ModelGate
						</a>
						<nav aria-label="Page">
							<a href="#results">Results</a>
							<a href="#how">How it holds</a>
							<a href="https://github.com/patelhashilkumar/modelgate">GitHub</a>
						</nav>
					</header>
					<div className="desk">
						<h1>
							<Decode text="A budget no AI app can overspend" delay={0.4} />
						</h1>
						<Rise delay={0.9}>
							<p className="about">
								ModelGate sits in front of AI models and holds each key to an exact limit, even when
								hundreds of requests arrive at the same moment. Try to break it.
							</p>
						</Rise>
						<Rise delay={1.1}>
							<div className="controls">
								<Magnet
									type="button"
									disabled={busy || key === ""}
									onClick={() => void send(PARALLEL)}
								>
									Fire {PARALLEL} requests at once
								</Magnet>
								<button
									type="button"
									className="plain"
									disabled={busy || key === ""}
									onClick={() => void send(1)}
								>
									Send one
								</button>
								<button
									type="button"
									className="plain"
									disabled={busy}
									onClick={() => void fresh()}
								>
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
											? `${count("ok")} answered, ${count("no")} refused${count("error") > 0 ? `, ${count("error")} failed` : ""}. Spent ${paise(spent)} of ${paise(limit)}.`
											: `This key can afford exactly ${CALLS} calls.`)}
							</p>
							<div
								className="bar"
								role="img"
								aria-label={`${paise(spent)} spent and ${paise(reserved)} held, of ${paise(limit)}`}
							>
								<i className="spent" style={{ width: share(spent) }} />
								<i className="held" style={{ width: share(reserved) }} />
							</div>
							<div className="figures">
								<span className="is-spent">Spent {paise(spent)}</span>
								<span className="is-held">Held {paise(reserved)}</span>
								<span className="is-left">Left {paise(limit - spent - reserved)}</span>
							</div>
						</Rise>
						{isFlat && (
							<div className="dots" aria-hidden="true">
								{shots.map((shot, i) => (
									<i key={i} className={shot} />
								))}
							</div>
						)}
					</div>
				</section>

				<section className="results" id="results">
					<h2>
						<Decode text="200 calls at once, on a budget for 10" />
					</h2>
					<figure>
						<p className="count">
							<Count to={CALLS} />
						</p>
						<Crowd of={PARALLEL} paid={CALLS} />
						<figcaption>accepted by ModelGate. All 10 are paid for.</figcaption>
					</figure>
					<figure className="over">
						<p className="count">
							<Count to={PARALLEL} />
						</p>
						<Crowd of={PARALLEL} paid={PARALLEL} />
						<figcaption>
							accepted by a simple database counter. That is 20 times the budget.
						</figcaption>
					</figure>
				</section>

				<section className="who">
					<h2>
						<Decode text="Who answered your calls" />
					</h2>
					{answers.length === 0 ? (
						<p>Nothing yet. Tick “Break provider A”, send one, and see provider B take over.</p>
					) : (
						<div className="scroll">
							<table>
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
										{answers.slice(0, 12).map((event) => (
											<motion.tr
												key={event.id}
												layout
												initial={{ opacity: 0, x: -30 }}
												animate={{ opacity: 1, x: 0 }}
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

				<section className="how" id="how">
					<h2>
						<Decode text="How it holds" />
					</h2>
					<ol>
						<Plate index={0} of={3}>
							<h3>Set aside</h3>
							<Purse isSettled={false} />
							<p>Before each call, it holds the most that call could cost.</p>
						</Plate>
						<Plate index={1} of={3}>
							<h3>Settle</h3>
							<Purse isSettled />
							<p>Afterwards it charges the real cost and frees the rest.</p>
						</Plate>
						<Plate index={2} of={3}>
							<h3>Never two at once</h3>
							<Queue />
							<p>
								One small database per key works strictly one request at a time, so two requests can
								never spend the same money.
							</p>
						</Plate>
					</ol>
					<h3>Call it from anything that speaks the OpenAI format</h3>
					<pre>{`curl ${location.origin}/v1/chat/completions \\
  -H "authorization: Bearer ${key || "YOUR_KEY"}" \\
  -H "content-type: application/json" \\
  -d '{"model":"fake/small","messages":[{"role":"user","content":"Say hello"}],"max_tokens":50}'`}</pre>
				</section>
			</main>
			<footer>
				<p>
					This demo uses made-up models and notional prices, so nothing is billed. Prompts and
					answers are not stored. For production, use a ready-made gateway unless you need strict
					budgets.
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
