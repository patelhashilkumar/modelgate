/** The 3D scene: one ball for each real request, a ring for the gate, and a tube with room for the whole budget. */
import {
	CapsuleGeometry,
	CircleGeometry,
	Color,
	DirectionalLight,
	DoubleSide,
	Group,
	InstancedMesh,
	MathUtils,
	Matrix4,
	Mesh,
	MeshBasicMaterial,
	MeshPhysicalMaterial,
	MeshStandardMaterial,
	PCFShadowMap,
	PerspectiveCamera,
	PlaneGeometry,
	PMREMGenerator,
	Quaternion,
	Scene,
	ShadowMaterial,
	SphereGeometry,
	TorusGeometry,
	Vector3,
	WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const MOST = 200;
const SIZE = 0.3;
const RING = new Vector3(0, 2.6, 0);
const TUBE_START = new Vector3(1.1, 2.35, 0);
const TUBE_STEP = new Vector3(0.62, -0.09, 0);
const PASS_SECONDS = 1.1;
const GRAVITY = 15;
const LONGEST_FRAME = 0.04;
const WHITE = new Color("#fff4ec");
const PAID = new Color("#ffd400");
const REFUSED = new Color("#7a1d00");

type Phase = "rest" | "rush" | "pass" | "held" | "fall" | "gone";
type Ball = {
	at: Vector3;
	speed: Vector3;
	home: Vector3;
	from: Vector3;
	phase: Phase;
	time: number;
	delay: number;
	seat: number;
	scale: number;
};

/** A loose cloud of balls, filled evenly from the middle. */
function cloud(i: number): Vector3 {
	const far = 2.35 * Math.cbrt((i + 0.5) / MOST);
	const turn = i * 2.399_963;
	const up = 1 - 2 * ((i * 0.754_878) % 1);
	const flat = Math.sqrt(1 - up * up);
	return new Vector3(
		-5.4 + far * flat * Math.cos(turn),
		2.75 + far * up,
		far * flat * Math.sin(turn),
	);
}

export class Gate {
	private readonly renderer: WebGLRenderer;
	private readonly scene = new Scene();
	private readonly camera = new PerspectiveCamera(32, 1, 0.1, 100);
	private readonly world = new Group();
	private readonly balls: InstancedMesh;
	private readonly film: Mesh<CircleGeometry, MeshBasicMaterial>;
	private readonly list: Array<Ball> = [];
	private readonly watcher: ResizeObserver;
	private readonly isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
	private readonly look = { x: 0, y: 0 };
	private seats = 0;
	private last = 0;
	private clock = 0;

	constructor(private readonly box: HTMLElement) {
		this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
		this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = PCFShadowMap;
		box.append(this.renderer.domElement);
		this.scene.environment = new PMREMGenerator(this.renderer).fromScene(
			new RoomEnvironment(),
			0.04,
		).texture;
		this.scene.environmentIntensity = 0.75;

		const sun = new DirectionalLight("#fff", 2.4);
		sun.position.set(-4, 11, 6);
		sun.castShadow = true;
		sun.shadow.mapSize.set(1024, 1024);
		sun.shadow.radius = 5;
		Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 9, bottom: -9 });
		this.scene.add(sun, this.world);

		const floor = new Mesh(new PlaneGeometry(80, 80), new ShadowMaterial({ opacity: 0.28 }));
		floor.rotation.x = -Math.PI / 2;
		floor.receiveShadow = true;

		const ring = new Mesh(
			new TorusGeometry(2, 0.46, 40, 120),
			new MeshPhysicalMaterial({ color: "#170a05", roughness: 0.22, clearcoat: 1 }),
		);
		ring.position.copy(RING);
		ring.rotation.y = Math.PI / 2;
		ring.castShadow = true;

		this.film = new Mesh(
			new CircleGeometry(1.7, 64),
			new MeshBasicMaterial({ color: "#fff4ec", transparent: true, opacity: 0, side: DoubleSide }),
		);
		this.film.position.copy(RING);
		this.film.rotation.y = Math.PI / 2;

		const long = TUBE_STEP.length() * 9;
		const tube = new Mesh(
			new CapsuleGeometry(SIZE + 0.1, long, 12, 40),
			new MeshPhysicalMaterial({
				color: "#fff",
				transparent: true,
				opacity: 0.26,
				roughness: 0.05,
				clearcoat: 1,
				depthWrite: false,
			}),
		);
		tube.position.copy(TUBE_START).addScaledVector(TUBE_STEP, 4.5);
		tube.quaternion.copy(
			new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), TUBE_STEP.clone().normalize()),
		);
		tube.castShadow = true;

		this.balls = new InstancedMesh(
			new SphereGeometry(SIZE, 28, 20),
			new MeshStandardMaterial({ roughness: 0.28 }),
			MOST,
		);
		this.balls.castShadow = true;
		this.balls.frustumCulled = false;
		this.world.add(floor, ring, this.film, tube, this.balls);

		for (let i = 0; i < MOST; i += 1) {
			const home = cloud(i);
			this.list.push({
				at: home.clone(),
				speed: new Vector3(),
				home,
				from: new Vector3(),
				phase: "rest",
				time: 0,
				delay: 0,
				seat: 0,
				scale: 1,
			});
			this.balls.setColorAt(i, WHITE);
		}
		this.watcher = new ResizeObserver(() => this.resize());
		this.watcher.observe(box);
		addEventListener("pointermove", this.point, { passive: true });
		this.renderer.setAnimationLoop((now) => this.frame(now));
	}

	private readonly point = (event: PointerEvent) => {
		this.look.x = event.clientX / innerWidth - 0.5;
		this.look.y = event.clientY / innerHeight - 0.5;
	};

	private resize() {
		const { clientWidth: width, clientHeight: height } = this.box;
		if (width === 0 || height === 0) return;
		this.renderer.setSize(width, height);
		this.camera.aspect = width / height;
		this.camera.updateProjectionMatrix();
	}

	/** Everything goes back to the start: nothing sent, nothing spent. */
	reset() {
		this.seats = 0;
		for (const [i, ball] of this.list.entries()) {
			Object.assign(ball, { phase: "rest", time: 0, scale: Math.min(ball.scale, 0.01) });
			ball.at.copy(ball.home);
			this.balls.setColorAt(i, WHITE);
		}
		this.recolour();
	}

	/** Sends the first balls towards the ring. They wait there until the real answer comes. */
	fire(count: number) {
		this.reset();
		for (const [i, ball] of this.list.entries()) {
			ball.scale = 1;
			if (i < count) Object.assign(ball, { phase: "rush", time: 0, delay: (i % 40) * 0.012 });
		}
	}

	/** The gateway's answer for one request. */
	settle(i: number, isPaid: boolean) {
		const ball = this.list[i];
		if (!ball) return;
		ball.from.copy(ball.at);
		ball.time = 0;
		this.balls.setColorAt(i, isPaid ? PAID : REFUSED);
		this.recolour();
		if (isPaid) {
			ball.phase = this.isStill ? "held" : "pass";
			ball.seat = 9 - (this.seats % 10);
			this.seats += 1;
		} else {
			ball.phase = this.isStill ? "gone" : "fall";
			ball.speed.set(-2.5 - Math.random() * 6, 1 + Math.random() * 5, (Math.random() - 0.5) * 9);
			this.film.material.opacity = 0.75;
		}
	}

	private recolour() {
		if (this.balls.instanceColor) this.balls.instanceColor.needsUpdate = true;
	}

	private move(ball: Ball, i: number, step: number) {
		ball.time += step;
		if (ball.phase === "rest") {
			ball.scale = Math.min(1, ball.scale + step * 2);
			ball.at.copy(ball.home);
			if (!this.isStill) ball.at.y += Math.sin(this.clock * 1.3 + i) * 0.07;
		} else if (ball.phase === "rush" && ball.time > ball.delay) {
			const turn = this.clock * 5 + i * 2.4;
			const near = new Vector3(
				-0.75 - (i % 7) * 0.24,
				RING.y + Math.sin(turn) * (0.35 + (i % 9) * 0.13),
				Math.cos(turn) * (0.35 + (i % 9) * 0.13),
			);
			ball.at.lerp(near, 1 - Math.exp(-step * 5));
		} else if (ball.phase === "pass" || ball.phase === "held") {
			const seat = TUBE_START.clone().addScaledVector(TUBE_STEP, ball.seat);
			const time = ball.phase === "held" ? 1 : Math.min(1, ball.time / PASS_SECONDS);
			if (time < 0.45)
				ball.at.lerpVectors(ball.from, TUBE_START, MathUtils.smoothstep(time / 0.45, 0, 1));
			else ball.at.lerpVectors(TUBE_START, seat, 1 - (1 - (time - 0.45) / 0.55) ** 3);
			if (time === 1) ball.phase = "held";
		} else if (ball.phase === "fall") {
			ball.speed.y -= GRAVITY * step;
			ball.at.addScaledVector(ball.speed, step);
			if (ball.at.y < SIZE) {
				ball.at.y = SIZE;
				ball.speed.y *= -0.5;
				ball.speed.x *= 0.82;
				ball.speed.z *= 0.82;
			}
		} else if (ball.phase === "gone") ball.scale = 0;
	}

	private frame(now: number) {
		const step = Math.min(LONGEST_FRAME, (now - this.last) / 1000);
		this.last = now;
		this.clock += step;
		const place = new Matrix4();
		for (const [i, ball] of this.list.entries()) {
			this.move(ball, i, step);
			place.makeScale(ball.scale, ball.scale, ball.scale).setPosition(ball.at);
			this.balls.setMatrixAt(i, place);
		}
		this.balls.instanceMatrix.needsUpdate = true;
		this.film.material.opacity = Math.max(0.1, this.film.material.opacity - step * 1.5);

		// On a tall screen the scene turns, so that the balls come towards the visitor.
		const isTall = this.camera.aspect < 1.25;
		const away = isTall ? 19 : Math.max(20, 33 / this.camera.aspect);
		const sway = this.isStill ? 0 : 1;
		const side = (isTall ? -0.98 : -0.36) + this.look.x * 0.22 * sway;
		const goal = new Vector3(
			Math.sin(side) * away,
			4.6 + this.look.y * 1.6 * sway,
			Math.cos(side) * away,
		);
		this.camera.position.lerp(goal, this.clock < 0.1 ? 1 : 1 - Math.exp(-step * 3));
		this.camera.lookAt(isTall ? 0 : 0.4, isTall ? 2.6 : 3.05, 0);
		this.renderer.render(this.scene, this.camera);
	}

	dispose() {
		this.renderer.setAnimationLoop(null);
		removeEventListener("pointermove", this.point);
		this.watcher.disconnect();
		this.renderer.dispose();
		this.renderer.domElement.remove();
	}
}
