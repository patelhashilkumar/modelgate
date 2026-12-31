/** The moving parts of the page, made with Motion for React. Smooth scrolling is done by Lenis. */
import Lenis from "lenis";
import {
	animate,
	inView,
	motion,
	useInView,
	useMotionTemplate,
	useMotionValue,
	useReducedMotion,
	useScroll,
	useSpring,
	useTransform,
} from "motion/react";
import type { ComponentProps, PointerEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

const SIGNS = "ABCDEFGHKLMNPRSTUVXYZ0123456789";
const PICTURE_MS = 14_000;
const PULL = 0.28;
const SPRING = { stiffness: 220, damping: 16, mass: 0.5 };

export function useSmoothScroll() {
	const isStill = useReducedMotion();
	useEffect(() => {
		if (isStill) return undefined;
		const lenis = new Lenis({ autoRaf: true, anchors: true, allowNestedScroll: true, lerp: 0.09 });
		return () => lenis.destroy();
	}, [isStill]);
}

/** Text that is worked out letter by letter, like a code. A screen reader gets the plain text at once. */
export function Decode({ text, delay = 0 }: { text: string; delay?: number }) {
	const isStill = useReducedMotion();
	const place = useRef<HTMLSpanElement>(null);
	const isSeen = useInView(place, { once: true, amount: 0.6 });
	const [solved, setSolved] = useState(0);
	const [turn, setTurn] = useState(0);
	useEffect(() => {
		if (!isSeen || isStill) return undefined;
		const run = animate(0, text.length, {
			duration: 0.6 + text.length * 0.028,
			delay,
			ease: "easeOut",
			onUpdate: (now) => {
				setSolved(Math.floor(now));
				setTurn((old) => old + 1);
			},
		});
		return () => run.stop();
	}, [isSeen, isStill, text, delay]);
	const isDone = isStill || solved >= text.length;
	return (
		<span ref={place} className="decode">
			<span className="unseen">{text}</span>
			<span aria-hidden="true" className="ghost">
				{text}
			</span>
			<span aria-hidden="true" className="code">
				{isDone
					? text
					: text
							.split("")
							.map((letter, i) =>
								i < solved || letter === " "
									? letter
									: i < solved + 5
										? SIGNS[(i * 7 + turn) % SIGNS.length]
										: "",
							)
							.join("")}
			</span>
		</span>
	);
}

/** A button that leans towards the pointer. */
export function Magnet(props: ComponentProps<typeof motion.button>) {
	const isStill = useReducedMotion();
	const [x, y] = [useSpring(0, SPRING), useSpring(0, SPRING)];
	const lean = (event: PointerEvent<HTMLButtonElement>) => {
		if (isStill || event.pointerType === "touch") return;
		const box = event.currentTarget.getBoundingClientRect();
		x.set((event.clientX - box.left - box.width / 2) * PULL * 0.4);
		y.set((event.clientY - box.top - box.height / 2) * PULL);
	};
	const rest = () => {
		x.set(0);
		y.set(0);
	};
	return (
		<motion.button
			{...props}
			style={{ x, y }}
			whileTap={{ scale: 0.97 }}
			onPointerMove={lean}
			onPointerLeave={rest}
		/>
	);
}

/** A number that counts up when it comes into view. */
export function Count({ to }: { to: number }) {
	const isStill = useReducedMotion();
	const place = useRef<HTMLSpanElement>(null);
	const isSeen = useInView(place, { once: true, amount: 0.5 });
	useEffect(() => {
		if (!isSeen || isStill || !place.current) return undefined;
		const box = place.current;
		const run = animate(0, to, {
			duration: 1.8,
			ease: [0.19, 1, 0.22, 1],
			onUpdate: (now) => (box.textContent = String(Math.round(now))),
		});
		return () => {
			run.stop();
			box.textContent = String(to);
		};
	}, [isSeen, isStill, to]);
	return <span ref={place}>{to}</span>;
}

/** 200 balls that light up in a wave. `paid` of them are bright. */
export function Crowd({ of, paid }: { of: number; paid: number }) {
	const place = useRef<HTMLDivElement>(null);
	const isSeen = useInView(place, { once: true, amount: 0.4 });
	return (
		<div ref={place} className={isSeen ? "crowd seen" : "crowd"} aria-hidden="true">
			{Array.from({ length: of }, (_, i) => (
				<i
					key={i}
					className={i < paid ? "in" : ""}
					style={{ animationDelay: `${(i % 25) * 24 + Math.floor(i / 25) * 55}ms` }}
				/>
			))}
		</div>
	);
}

/** A steel plate that stays in place while the next one slides over it. A light follows the pointer. */
export function Plate({ index, of, children }: { index: number; of: number; children: ReactNode }) {
	const isStill = useReducedMotion();
	const place = useRef<HTMLLIElement>(null);
	const [isMoving, setMoving] = useState(false);
	// The little pictures move for a while when a plate is reached, then rest.
	useEffect(() => {
		if (!place.current) return undefined;
		return inView(
			place.current,
			() => {
				setMoving(true);
				const rest = setTimeout(() => setMoving(false), PICTURE_MS);
				return () => {
					clearTimeout(rest);
					setMoving(false);
				};
			},
			{ amount: 0.4 },
		);
	}, []);
	const { scrollYProgress } = useScroll({ target: place, offset: ["start start", "end start"] });
	const scale = useTransform(scrollYProgress, [0, 1], [1, index < of - 1 && !isStill ? 0.86 : 1]);
	const dim = useTransform(scrollYProgress, [0, 1], [1, index < of - 1 && !isStill ? 0.35 : 1]);
	const [x, y] = [useMotionValue(-400), useMotionValue(-400)];
	const shine = useMotionTemplate`radial-gradient(26rem circle at ${x}px ${y}px, #9cc4ff38, transparent)`;
	return (
		<li ref={place}>
			<motion.div
				className={isMoving ? "plate seen" : "plate"}
				style={{ scale, opacity: dim }}
				onPointerMove={(event) => {
					const box = event.currentTarget.getBoundingClientRect();
					x.set(event.clientX - box.left);
					y.set(event.clientY - box.top);
				}}
			>
				<motion.span className="shine" aria-hidden="true" style={{ background: shine }} />
				{children}
			</motion.div>
		</li>
	);
}

const SHOWN = 10;

/** What happens to the money of one call. `held` is set aside first; then only the real cost stays. */
export function Purse({ isSettled }: { isSettled: boolean }) {
	return (
		<div className={isSettled ? "purse settled" : "purse"} aria-hidden="true">
			{Array.from({ length: SHOWN }, (_, i) => (
				<i key={i} style={{ animationDelay: `${i * 90}ms` }} />
			))}
		</div>
	);
}

/** Requests that go through a narrow place one at a time. */
export function Queue() {
	return (
		<div className="queue" aria-hidden="true">
			{Array.from({ length: SHOWN }, (_, i) => (
				<i key={i} style={{ animationDelay: `${i * -0.8}s` }} />
			))}
			<b />
		</div>
	);
}

/** Comes in from below, one after another. */
export function Rise({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
	const isStill = useReducedMotion();
	return (
		<motion.div
			initial={isStill ? false : { opacity: 0, y: 26 }}
			animate={{ opacity: 1, y: 0 }}
			transition={{ duration: 0.9, delay, ease: [0.19, 1, 0.22, 1] }}
		>
			{children}
		</motion.div>
	);
}
