/** The picture in the demo: one dot for each real request, a limit, and room for the calls that fit the budget. */
export type Shot = "ok" | "no" | "error";
type Dot = {
	x: number;
	y: number;
	vx: number;
	vy: number;
	state: "rest" | "sent" | Shot;
	seat: number;
	wait: number;
};
type Spot = { x: number; y: number };
export type Plan = {
	home: Array<Spot>;
	seats: Array<Spot>;
	size: number;
	/** The limit: a line from a to b, with an opening around the middle. */
	limit: { a: Spot; b: Spot; gap: number };
	isTall: boolean;
};

const COLUMNS = 20;
const INK = "#0d1016";
const BLUE = "#1f3dff";
const GREY = "#a9b0bd";
const AMBER = "#b86a00";
const STIFF = 90;
const DAMP = 15;
const LONGEST_FRAME = 0.032;
const CALM = 0.06;

/** Where everything stands. On a narrow screen the requests go down the page, and not across it. */
export function plan(width: number, height: number, count: number, seats: number): Plan {
	const isTall = width < 640;
	const rows = Math.ceil(count / COLUMNS);
	const room = isTall ? width : width * 0.52;
	const step = Math.min(room / COLUMNS, (isTall ? height * 0.5 : height) / rows);
	const size = step * 0.33;
	const top = isTall ? step / 2 : (height - step * (rows - 1)) / 2;
	const left = isTall ? (width - step * (COLUMNS - 1)) / 2 : step / 2;
	const home = Array.from({ length: count }, (_, i) => ({
		x: left + (i % COLUMNS) * step,
		y: top + Math.floor(i / COLUMNS) * step,
	}));
	if (isTall) {
		const y = height * 0.68;
		return {
			home,
			size,
			isTall,
			limit: { a: { x: 0, y }, b: { x: width, y }, gap: step * 1.5 },
			seats: Array.from({ length: seats }, (_, i) => ({
				x: width / 2 + (i - (seats - 1) / 2) * step * 1.7,
				y: height - step * 1.6,
			})),
		};
	}
	const x = width * 0.7;
	return {
		home,
		size,
		isTall,
		limit: { a: { x, y: 0 }, b: { x, y: height }, gap: step * 1.5 },
		seats: Array.from({ length: seats }, (_, i) => ({
			x: width * 0.86 + ((i % 2) - 0.5) * step * 2.1,
			y: height / 2 + (Math.floor(i / 2) - (seats / 2 - 1) / 2) * step * 2,
		})),
	};
}

export class Flow {
	private readonly pen: CanvasRenderingContext2D;
	private readonly dots: Array<Dot>;
	private readonly watcher: ResizeObserver;
	private readonly isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
	private where: Plan;
	private taken = 0;
	private flash = 0;
	private last = 0;
	private isAwake = false;

	constructor(
		private readonly canvas: HTMLCanvasElement,
		private readonly count: number,
		private readonly seats: number,
	) {
		const pen = canvas.getContext("2d");
		if (!pen) throw new Error("No canvas");
		this.pen = pen;
		this.where = plan(canvas.clientWidth, canvas.clientHeight, count, seats);
		this.dots = this.where.home.map(({ x, y }) => ({
			x,
			y,
			vx: 0,
			vy: 0,
			state: "rest",
			seat: 0,
			wait: 0,
		}));
		this.watcher = new ResizeObserver(() => this.fit());
		this.watcher.observe(canvas);
	}

	private fit() {
		const dots = Math.min(2, devicePixelRatio);
		const { clientWidth: width, clientHeight: height } = this.canvas;
		if (width === 0) return;
		this.canvas.width = width * dots;
		this.canvas.height = height * dots;
		this.pen.setTransform(dots, 0, 0, dots, 0, 0);
		this.where = plan(width, height, this.count, this.seats);
		for (const [i, dot] of this.dots.entries()) Object.assign(dot, this.goal(dot, i));
		this.paint();
	}

	reset() {
		this.taken = 0;
		for (const dot of this.dots) Object.assign(dot, { state: "rest", seat: 0, wait: 0 });
		this.wake();
	}

	fire(count: number) {
		this.reset();
		for (const [i, dot] of this.dots.entries())
			if (i < count)
				Object.assign(dot, { state: "sent", wait: this.isStill ? 0 : (i % 37) * 0.011 });
	}

	settle(i: number, shot: Shot) {
		const dot = this.dots[i];
		if (!dot) return;
		dot.state = shot;
		dot.wait = 0;
		if (shot === "ok") {
			dot.seat = this.taken % this.seats;
			this.taken += 1;
		} else if (!this.isStill) {
			// Pushed back from the limit.
			const push = 260 + (i % 9) * 40;
			if (this.where.isTall) dot.vy -= push;
			else dot.vx -= push;
			if (shot === "no") this.flash = 1;
		}
		this.wake();
	}

	private goal(dot: Dot, i: number): Spot {
		const home = this.where.home[i] ?? { x: 0, y: 0 };
		if (dot.state === "ok") return this.where.seats[dot.seat] ?? home;
		if (dot.state !== "sent" || dot.wait > 0) return home;
		// A crowd that presses against the limit, close together around its opening.
		const { a, b } = this.where.limit;
		const turn = i * 2.399_963;
		const far = Math.sqrt(i + 0.5) * this.where.size * 1.75;
		const back = this.where.size * 2 + Math.abs(Math.cos(turn)) * far;
		const side = Math.sin(turn) * far * 1.15;
		// The crowd is as wide as the stage allows.
		const half = (this.where.isTall ? b.x - a.x : b.y - a.y) / 2 - this.where.size * 1.6;
		const widest = Math.sqrt(this.count) * this.where.size * 1.75 * 1.15;
		const aside = side * Math.min(1, half / widest);
		return this.where.isTall
			? { x: (a.x + b.x) / 2 + aside, y: a.y - back }
			: { x: a.x - back, y: (a.y + b.y) / 2 + aside };
	}

	private wake() {
		if (this.isAwake) return;
		this.isAwake = true;
		this.last = performance.now();
		requestAnimationFrame((now) => this.frame(now));
	}

	private frame(now: number) {
		const time = Math.min(LONGEST_FRAME, (now - this.last) / 1000);
		this.last = now;
		this.flash = Math.max(0, this.flash - time * 1.6);
		let isMoving = this.flash > 0;
		for (const [i, dot] of this.dots.entries()) {
			dot.wait = Math.max(0, dot.wait - time);
			const { x, y } = this.goal(dot, i);
			if (this.isStill) Object.assign(dot, { x, y });
			else {
				dot.vx += ((x - dot.x) * STIFF - dot.vx * DAMP) * time;
				dot.vy += ((y - dot.y) * STIFF - dot.vy * DAMP) * time;
				dot.x += dot.vx * time;
				dot.y += dot.vy * time;
			}
			isMoving ||=
				dot.wait > 0 ||
				Math.abs(x - dot.x) + Math.abs(y - dot.y) > CALM ||
				Math.abs(dot.vx) + Math.abs(dot.vy) > 1;
		}
		this.paint();
		if (isMoving) requestAnimationFrame((next) => this.frame(next));
		else this.isAwake = false;
	}

	private paint() {
		const { pen, where } = this;
		const { a, b, gap } = where.limit;
		pen.clearRect(0, 0, this.canvas.width, this.canvas.height);
		pen.lineCap = "round";
		pen.lineWidth = 1.5;
		pen.strokeStyle = "#c9ced8";
		for (const { x, y } of where.seats) {
			pen.beginPath();
			pen.arc(x, y, where.size * 1.35, 0, Math.PI * 2);
			pen.stroke();
		}
		pen.lineWidth = 6;
		pen.strokeStyle =
			this.flash > 0 ? `color-mix(in srgb, #ff4a1c ${this.flash * 100}%, ${INK})` : INK;
		const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		for (const [end, way] of [
			[a, -1],
			[b, 1],
		] as const) {
			pen.beginPath();
			pen.moveTo(end.x - (where.isTall ? way * 3 : 0), end.y - (where.isTall ? 0 : way * 3));
			pen.lineTo(
				middle.x + (where.isTall ? way * gap : 0),
				middle.y + (where.isTall ? 0 : way * gap),
			);
			pen.stroke();
		}
		for (const dot of this.dots) {
			pen.beginPath();
			const isPaid = dot.state === "ok";
			pen.arc(dot.x, dot.y, where.size * (isPaid ? 1.35 : 1), 0, Math.PI * 2);
			if (dot.state === "no" || dot.state === "error") {
				pen.lineWidth = 1.6;
				pen.strokeStyle = dot.state === "no" ? GREY : AMBER;
				pen.stroke();
			} else {
				pen.fillStyle = isPaid ? BLUE : INK;
				pen.fill();
			}
		}
	}

	dispose() {
		this.watcher.disconnect();
	}
}
