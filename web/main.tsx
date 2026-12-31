import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

const CALLS = 10;
const PARALLEL = 200;
const RETRY_MS = 1500;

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
	const [key, setKey] = useState("");
	const [state, setState] = useState<State | null>(null);
	const [shots, setShots] = useState<Array<Shot>>([]);
	const [broken, setBroken] = useState(false);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState("");
	const started = useRef(false);

	const fresh = useCallback(async () => {
		setShots([]);
		setProblem("");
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
		<main>
			<h1>A budget no AI app can overspend</h1>
			<p className="soft">
				ModelGate sits in front of AI models and holds each key to an exact limit, even when
				hundreds of requests arrive at the same moment. Try to break it.
			</p>

			<section className="panel" aria-label="Demo">
				<h2>This key can afford exactly {CALLS} calls</h2>
				<div
					className="bar"
					role="img"
					aria-label={`${paise(spent)} spent and ${paise(reserved)} held, of ${paise(limit)}`}
				>
					<i className="spent" style={{ width: share(spent) }} />
					<i className="held" style={{ width: share(reserved) }} />
				</div>
				<div className="figures">
					<span style={{ "--dot": "var(--spent)" } as object}>Spent {paise(spent)}</span>
					<span style={{ "--dot": "var(--held)" } as object}>Held {paise(reserved)}</span>
					<span style={{ "--dot": "var(--free)" } as object}>
						Left {paise(limit - spent - reserved)}
					</span>
				</div>
				<div className="controls">
					<button type="button" disabled={busy || key === ""} onClick={() => void send(PARALLEL)}>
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
				<div className="dots" aria-hidden="true">
					{shots.map((shot, i) => (
						<i key={i} className={shot} />
					))}
				</div>
				<p className={finished && spent <= limit ? "verdict good" : "verdict"} role="status">
					{problem ||
						(busy
							? "Sending…"
							: finished
								? `${count("ok")} answered, ${count("no")} refused${count("error") > 0 ? `, ${count("error")} failed` : ""}. Spent ${paise(spent)} of ${paise(limit)}.`
								: "")}
				</p>
			</section>

			<section className="panel">
				<h2>Who answered</h2>
				{answers.length === 0 ? (
					<p className="soft">Nothing yet. Tick “Break provider A” to see provider B take over.</p>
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
								{answers.slice(0, 12).map((event) => (
									<tr key={event.id}>
										<td>{event.provider || "none"}</td>
										<td>{event.status}</td>
										<td>{event.attempts}</td>
										<td>{paise(event.cost)}</td>
										<td>{event.ms} ms</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>

			<section className="panel">
				<h2>How it holds</h2>
				<p>
					Before each call, ModelGate sets aside the most that call could cost. Afterwards it
					charges the real cost and frees the rest. One small database per key does this strictly
					one request at a time, so two requests can never spend the same money.
				</p>
				<pre>{`curl ${location.origin}/v1/chat/completions \\
  -H "authorization: Bearer ${key || "YOUR_KEY"}" \\
  -H "content-type: application/json" \\
  -d '{"model":"fake/small","messages":[{"role":"user","content":"Say hello"}],"max_tokens":50}'`}</pre>
				<p className="soft">
					This demo uses made-up models and notional prices, so nothing is billed. Prompts and
					answers are not stored. For production, use a ready-made gateway unless you need strict
					budgets.{" "}
					<a href="https://github.com/patelhashilkumar/modelgate">Source code and results</a>
				</p>
			</section>
		</main>
	);
}

const root = document.getElementById("root");
if (root) {
	createRoot(root).render(
		<StrictMode>
			<App />
		</StrictMode>,
	);
}
