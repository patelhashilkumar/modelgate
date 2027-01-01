/** The smaller moving parts of the page, made with Motion for React. Smooth scrolling is done by Lenis. */
import Lenis from "lenis";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

const OUT = [0.22, 1, 0.36, 1] as const;

export function useSmoothScroll() {
	const isStill = useReducedMotion();
	// The browser looked for the section in the address before React had drawn it.
	useEffect(() => {
		document.getElementById(location.hash.slice(1))?.scrollIntoView();
	}, []);
	useEffect(() => {
		if (isStill) return undefined;
		const lenis = new Lenis({
			autoRaf: true,
			anchors: true,
			allowNestedScroll: true,
			lerp: 0.17,
		});
		return () => lenis.destroy();
	}, [isStill]);
}

/** Comes up a little when it is reached. */
export function Rise({ children, className }: { children: ReactNode; className?: string }) {
	const isStill = useReducedMotion();
	return (
		<motion.div
			className={className}
			initial={isStill ? false : { opacity: 0, y: 24 }}
			whileInView={{ opacity: 1, y: 0 }}
			viewport={{ once: true, amount: 0.25 }}
			transition={{ duration: 0.7, ease: OUT }}
		>
			{children}
		</motion.div>
	);
}

/** Two bars on one scale. The first stops at the budget, and the second goes on to twenty times that. */
export function Overrun() {
	const grow = (delay: number, duration: number) => ({
		initial: { scaleX: 0 },
		whileInView: { scaleX: 1 },
		viewport: { once: true, amount: 0.9 },
		transition: { delay, duration, ease: OUT },
	});
	return (
		<div className="overrun">
			<div className="lane">
				<p>
					<b>ModelGate</b> accepted 10, and all 10 were paid for
				</p>
				<div>
					<motion.i className="fits" {...grow(0.1, 0.5)} />
				</div>
			</div>
			<div className="lane">
				<p>
					<b>A simple database counter</b> accepted all 200
				</p>
				<div>
					<motion.i className="over" {...grow(0.3, 1.5)} />
				</div>
			</div>
			<p className="mark">The budget</p>
		</div>
	);
}

const STEPS = [
	{
		name: "Set aside",
		text: "Before a call, ModelGate holds the most it could cost: every byte you send, plus the longest answer you allow.",
		bars: [0, 62, 38],
	},
	{
		name: "Call",
		text: "The request goes to the model. Other calls can only use what is not held, so they can never spend the same money.",
		bars: [0, 62, 38],
	},
	{
		name: "Settle",
		text: "The real cost is charged, and the rest is free again at once.",
		bars: [17, 0, 83],
	},
] as const;

function label(kind: "charged" | "held" | "free", step: number) {
	if (kind === "charged") return "Charged";
	if (kind === "free") return "Free to use";
	return step === 1 ? "In use by this call" : "Held";
}

/** One call, step by step. */
export function Ledger() {
	const [at, setAt] = useState(0);
	const step = STEPS[at] ?? STEPS[0];
	return (
		<div className="ledger">
			<div className="steps" role="group" aria-label="Steps of one call">
				{STEPS.map(({ name }, i) => (
					<button key={name} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
						<span>{i + 1}</span>
						{name}
					</button>
				))}
			</div>
			<div className="money" aria-hidden="true">
				{(["charged", "held", "free"] as const).map((kind, i) => (
					<motion.div
						key={kind}
						className={kind}
						initial={false}
						animate={{ flexGrow: step.bars[i] ?? 0, opacity: step.bars[i] ? 1 : 0 }}
						transition={{ duration: 0.6, ease: OUT }}
					>
						<span>{step.bars[i] ? label(kind, at) : ""}</span>
					</motion.div>
				))}
			</div>
			<div className="says" aria-live="polite">
				<AnimatePresence mode="wait" initial={false}>
					<motion.p
						key={step.name}
						initial={{ opacity: 0, y: 10 }}
						animate={{ opacity: 1, y: 0 }}
						exit={{ opacity: 0, y: -8 }}
						transition={{ duration: 0.18 }}
					>
						{step.text}
					</motion.p>
				</AnimatePresence>
			</div>
		</div>
	);
}

/** Code in a few languages, with a button that copies it. */
export function Snippets({ list }: { list: Array<{ name: string; code: string }> }) {
	const [at, setAt] = useState(0);
	const [said, setSaid] = useState("Copy");
	const box = useRef<HTMLPreElement>(null);
	const copy = async () => {
		const isDone = await navigator.clipboard.writeText(list[at]?.code ?? "").then(
			() => true,
			() => false,
		);
		if (!isDone && box.current) getSelection()?.selectAllChildren(box.current);
		setSaid(isDone ? "Copied" : "Selected");
		setTimeout(() => setSaid("Copy"), 2000);
	};
	return (
		<div className="snippets">
			<div className="tabs">
				<div role="group" aria-label="Language">
					{list.map(({ name }, i) => (
						<button key={name} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
							{name}
						</button>
					))}
				</div>
				<button type="button" className="copy" onClick={() => void copy()}>
					{said}
				</button>
			</div>
			<pre ref={box}>
				{(list[at]?.code ?? "").split("\n").map((line, i) => (
					<span key={i} className={line.includes("modelgate") ? "changed" : ""}>
						{line}
						{"\n"}
					</span>
				))}
			</pre>
		</div>
	);
}
