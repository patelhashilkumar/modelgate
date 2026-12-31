/**
 * The scene: one steel ball for each real request, and a steel ring as the gate.
 *
 * The ring itself is a picture made with Blender (see scripts/scene). It comes as three layers, one for each group of
 * lights, so the page can turn the lights up and down live. The balls are drawn here in 3D with the same camera.
 */
import {
	AdditiveBlending,
	AgXToneMapping,
	BackSide,
	BoxGeometry,
	BufferAttribute,
	BufferGeometry,
	CanvasTexture,
	Color,
	Group,
	InstancedMesh,
	LatheGeometry,
	LinearFilter,
	MathUtils,
	Matrix4,
	Mesh,
	MeshBasicMaterial,
	MeshStandardMaterial,
	PerspectiveCamera,
	PlaneGeometry,
	PMREMGenerator,
	PointLight,
	Points,
	PointsMaterial,
	Scene,
	ShaderMaterial,
	SphereGeometry,
	TextureLoader,
	Vector2,
	Vector3,
	WebGLRenderer,
} from "three";

const MOST = 200;
const SIZE = 0.23;
/** Places are written as in Blender: x along the way of the requests, y away from the camera, z up. */
const RING = new Vector3(0, 0, 3.25);
const OPENING = 1.55;
const HALF = 0.75;
const PASS_SECONDS = 1.5;
const GRAVITY = 13;
const LONGEST_FRAME = 0.04;
const STEEL = new Color("#dfe6ee");
const PAID = new Color("#ffc44a");
const REFUSED = new Color("#ff2a12");
const FAILED = new Color("#6b7280");
const COLD = new Color("#3a3030");
const WIDE = {
	name: "gate",
	aspect: 16 / 9,
	at: new Vector3(-6.6, -14.2, 3.3),
	to: new Vector3(0, 0, 2.95),
	up: Math.atan((18 / 42) * (9 / 16)) * 2,
	scales: { room: 2.877, white: 16, red: 16 },
};
const TALL = {
	name: "gate-tall",
	aspect: 0.6,
	at: new Vector3(-9.5, -15, 4.6),
	to: new Vector3(0.1, 0, 3.4),
	up: Math.atan(18 / 58) * 2,
	scales: { room: 5.148, white: 16, red: 16 },
};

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
	colour: Color;
};

/** From Blender's directions to those of three.js. */
const turn = ({ x, y, z }: Vector3) => new Vector3(x, z, -y);

/** A loose cloud of balls, filled evenly from the middle. */
function cloud(i: number): Vector3 {
	const far = Math.cbrt((i + 0.5) / MOST);
	const angle = i * 2.399_963;
	const up = 1 - 2 * ((i * 0.754_878) % 1);
	const flat = Math.sqrt(1 - up * up);
	return new Vector3(
		-6.6 + far * flat * Math.cos(angle) * 3.4,
		far * flat * Math.sin(angle) * 2.4,
		3.45 + far * up * 2.1,
	);
}

/** What the steel balls reflect: a dark hall with a few long lamps. */
function hall(): Scene {
	const scene = new Scene();
	scene.add(
		new Mesh(
			new SphereGeometry(20),
			new MeshBasicMaterial({ color: new Color(0.02, 0.035, 0.07), side: BackSide }),
		),
	);
	const lamps: Array<[Vector3, Vector3, number]> = [
		[new Vector3(-8, 11, 6), new Vector3(9, 0.4, 5), 9],
		[new Vector3(8, 7, 9), new Vector3(3, 6, 0.4), 6],
		[new Vector3(2, 5, -13), new Vector3(14, 5, 0.4), 2.5],
	];
	for (const [at, size, power] of lamps) {
		const lamp = new Mesh(
			new BoxGeometry(size.x, size.y, size.z),
			new MeshBasicMaterial({ color: new Color(power * 0.8, power * 0.9, power) }),
		);
		lamp.position.copy(at);
		scene.add(lamp);
	}
	return scene;
}

function glowTexture(): CanvasTexture {
	const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 64 });
	const pen = canvas.getContext("2d");
	if (pen) {
		const fade = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
		fade.addColorStop(0, "rgb(255 255 255 / 0.9)");
		fade.addColorStop(0.25, "rgb(255 255 255 / 0.3)");
		fade.addColorStop(1, "rgb(255 255 255 / 0)");
		pen.fillStyle = fade;
		pen.fillRect(0, 0, 64, 64);
	}
	return new CanvasTexture(canvas);
}

export class Gate {
	private readonly renderer: WebGLRenderer;
	private readonly scene = new Scene();
	private readonly camera = new PerspectiveCamera(30, 1, 0.1, 100);
	private readonly balls: InstancedMesh;
	private readonly twins: InstancedMesh;
	private readonly glow: Points<BufferGeometry, PointsMaterial>;
	private readonly plate: ShaderMaterial;
	private readonly lamp = new PointLight("#cfe6ff", 40, 14, 1.6);
	private readonly list: Array<Ball> = [];
	private readonly watcher: ResizeObserver;
	private readonly isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
	private readonly look = { x: 0, y: 0 };
	private view: typeof WIDE;
	private seats = 0;
	private last = 0;
	private clock = 0;
	private alarm = 0;
	private power = 0;

	constructor(private readonly box: HTMLElement) {
		this.view = box.clientWidth / box.clientHeight < 1 ? TALL : WIDE;
		this.renderer = new WebGLRenderer({ antialias: true });
		this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
		this.renderer.toneMapping = AgXToneMapping;
		this.renderer.toneMappingExposure = 1.25;
		this.renderer.setClearColor("#020306");
		box.append(this.renderer.domElement);
		this.scene.environment = new PMREMGenerator(this.renderer).fromScene(hall(), 0.01).texture;

		this.plate = this.backdrop();
		const world = new Group();
		world.rotation.x = -Math.PI / 2;
		this.scene.add(world);
		this.lamp.position.set(-0.4, 0, RING.z);
		world.add(this.lamp, ...this.blockers());

		const shape = new SphereGeometry(SIZE, 32, 24);
		this.balls = new InstancedMesh(
			shape,
			new MeshStandardMaterial({ metalness: 1, roughness: 0.16 }),
			MOST,
		);
		// The same balls again, upside down below the floor: their reflection in it.
		this.twins = new InstancedMesh(
			shape,
			new MeshStandardMaterial({
				metalness: 1,
				roughness: 0.5,
				transparent: true,
				opacity: 0.16,
				depthTest: false,
				depthWrite: false,
			}),
			MOST,
		);
		const spots = new BufferGeometry();
		spots.setAttribute("position", new BufferAttribute(new Float32Array(MOST * 3), 3));
		spots.setAttribute("color", new BufferAttribute(new Float32Array(MOST * 3), 3));
		this.glow = new Points(
			spots,
			new PointsMaterial({
				size: 2.1,
				map: glowTexture(),
				vertexColors: true,
				blending: AdditiveBlending,
				transparent: true,
				depthWrite: false,
				toneMapped: false,
			}),
		);
		this.twins.renderOrder = 1;
		this.balls.renderOrder = 2;
		this.glow.renderOrder = 3;
		for (const one of [this.balls, this.twins, this.glow]) one.frustumCulled = false;
		world.add(this.twins, this.balls, this.glow);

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
				scale: 0,
				colour: STEEL.clone(),
			});
		}
		this.watcher = new ResizeObserver(() => this.resize());
		this.watcher.observe(box);
		addEventListener("pointermove", this.point, { passive: true });
		this.renderer.setAnimationLoop((now) => this.frame(now));
	}

	private layer(name: string) {
		const texture = new TextureLoader().load(`/scene/${this.view.name}-${name}.webp`);
		texture.minFilter = LinearFilter;
		texture.generateMipmaps = false;
		return texture;
	}

	/** A turned phone gets the picture of the other shape. */
	private reshape(view: typeof WIDE) {
		this.view = view;
		const { uniforms } = this.plate;
		for (const name of ["room", "white", "red"]) {
			const uniform = uniforms[name];
			if (!uniform) continue;
			uniform.value.dispose();
			uniform.value = this.layer(name);
		}
		uniforms["scales"]?.value.set(view.scales.room, view.scales.white, view.scales.red);
	}

	/** The Blender picture, mixed from its light layers. Each layer holds the square root of its light. */
	private backdrop(): ShaderMaterial {
		const { room, white, red } = this.view.scales;
		const material = new ShaderMaterial({
			depthTest: false,
			depthWrite: false,
			uniforms: {
				room: { value: this.layer("room") },
				white: { value: this.layer("white") },
				red: { value: this.layer("red") },
				scales: { value: new Vector3(room, white, red) },
				power: { value: new Vector3(1, 0, 0) },
				crop: { value: new Vector2(1, 1) },
				shift: { value: new Vector2() },
			},
			vertexShader: `varying vec2 at; uniform vec2 crop, shift;
				void main() { at = uv * crop + (1.0 - crop) * 0.5 + shift; gl_Position = vec4(position.xy, 1.0, 1.0); }`,
			fragmentShader: `varying vec2 at; uniform sampler2D room, white, red; uniform vec3 scales, power;
				vec3 light(sampler2D map) { vec3 c = texture2D(map, at).rgb; return c * c; }
				void main() {
					vec3 sum = light(room) * scales.x * power.x + light(white) * scales.y * power.y + light(red) * scales.z * power.z;
					gl_FragColor = vec4(sum, 1.0);
					#include <tonemapping_fragment>
					#include <colorspace_fragment>
				}`,
		});
		const sheet = new Mesh(new PlaneGeometry(2, 2), material);
		sheet.frustumCulled = false;
		sheet.renderOrder = -2;
		this.scene.add(sheet);
		return material;
	}

	/** Unseen copies of the ring and its plinth. They only hide the balls that are behind the picture's steel. */
	private blockers(): Array<Mesh> {
		const hidden = new MeshBasicMaterial({ colorWrite: false });
		const [inner, outer] = [OPENING + 0.12, OPENING + 1.52];
		const ring = new Mesh(
			new LatheGeometry(
				[
					[inner, -HALF - 0.1],
					[outer - 0.4, -HALF],
					[outer, -HALF + 0.3],
					[outer, HALF - 0.3],
					[outer - 0.4, HALF],
					[inner, HALF + 0.1],
					[inner, -HALF - 0.1],
				].map(([far = 0, along = 0]) => new Vector2(far, along)),
				96,
			),
			hidden,
		);
		hidden.side = 2;
		ring.rotation.z = -Math.PI / 2;
		ring.position.copy(RING);
		const plinth = new Mesh(new BoxGeometry(2.6, 3.6, 0.5), hidden);
		plinth.position.set(0, 0, 0.12);
		for (const one of [ring, plinth]) one.renderOrder = -1;
		return [ring, plinth];
	}

	private readonly point = (event: PointerEvent) => {
		this.look.x = event.clientX / innerWidth - 0.5;
		this.look.y = event.clientY / innerHeight - 0.5;
	};

	private resize() {
		const { clientWidth: width, clientHeight: height } = this.box;
		if (width === 0 || height === 0) return;
		this.renderer.setSize(width, height);
		const aspect = width / height;
		const view = aspect < 1 ? TALL : WIDE;
		if (view !== this.view) this.reshape(view);
		const { up, at, to } = this.view;
		// The picture covers the box, and the camera sees exactly the part of it that is left.
		const crop = new Vector2(
			Math.min(1, aspect / this.view.aspect),
			Math.min(1, this.view.aspect / aspect),
		);
		this.plate.uniforms["crop"]?.value.copy(crop);
		this.camera.aspect = aspect;
		this.camera.fov = MathUtils.radToDeg(Math.atan(Math.tan(up / 2) * crop.y) * 2);
		this.camera.position.copy(turn(at));
		this.camera.lookAt(turn(to));
		this.camera.updateProjectionMatrix();
	}

	/** Everything goes back to the start: nothing sent, nothing spent. */
	reset() {
		this.seats = 0;
		this.alarm = 0;
		for (const ball of this.list) {
			Object.assign(ball, { phase: "rest", time: 0, scale: Math.min(ball.scale, 0.01) });
			ball.at.copy(ball.home);
			ball.colour.copy(STEEL);
		}
	}

	/** Sends the first balls towards the ring. They wait there until the real answer comes. */
	fire(count: number) {
		this.reset();
		for (const [i, ball] of this.list.entries()) {
			ball.scale = 1;
			if (i < count) Object.assign(ball, { phase: "rush", time: 0, delay: (i % 40) * 0.014 });
		}
	}

	/** The gateway's answer for one request. */
	settle(i: number, answer: "ok" | "no" | "error") {
		const ball = this.list[i];
		if (!ball) return;
		ball.from.copy(ball.at);
		ball.time = 0;
		ball.colour.copy(answer === "ok" ? PAID : answer === "no" ? REFUSED : FAILED);
		if (answer === "ok") {
			ball.phase = this.isStill ? "held" : "pass";
			ball.seat = 9 - (this.seats % 10);
			this.seats += 1;
		} else {
			ball.phase = this.isStill ? "gone" : "fall";
			ball.speed.set(
				-1.5 - Math.random() * 6,
				-Math.random() * 6 + (Math.random() < 0.3 ? 4 : 0),
				Math.random() * 5,
			);
			// Only a real refusal by the budget turns the ring red. A failed request is grey.
			if (answer === "no") this.alarm = 1;
		}
	}

	private move(ball: Ball, i: number, step: number) {
		ball.time += step;
		if (ball.phase === "rest") {
			ball.scale = Math.min(1, ball.scale + step * 1.6);
			ball.at.copy(ball.home);
			if (!this.isStill) {
				ball.at.z += Math.sin(this.clock * 0.9 + i) * 0.1;
				ball.at.x += Math.cos(this.clock * 0.6 + i * 1.7) * 0.08;
			}
		} else if (ball.phase === "rush" && ball.time > ball.delay) {
			const angle = (this.isStill ? 0 : this.clock * 4) + i * 2.4;
			const far = 0.2 + (i % 11) * 0.115;
			const near = new Vector3(
				-1.3 - (i % 9) * 0.3,
				Math.cos(angle) * far,
				RING.z + Math.sin(angle) * far,
			);
			ball.at.lerp(near, this.isStill ? 1 : 1 - Math.exp(-step * 4.5));
		} else if (ball.phase === "pass" || ball.phase === "held") {
			const seat = new Vector3(2 + ball.seat * 0.56, 0, SIZE + 0.1);
			const time = ball.phase === "held" ? 1 : Math.min(1, ball.time / PASS_SECONDS);
			const out = new Vector3(1.4, 0, RING.z);
			if (time < 0.4) ball.at.lerpVectors(ball.from, out, MathUtils.smoothstep(time / 0.4, 0, 1));
			else {
				const part = (time - 0.4) / 0.6;
				ball.at.lerpVectors(out, seat, 1 - (1 - part) ** 2);
				// It drops like a real ball, and bounces once.
				const drop =
					part < 0.6 ? 1 - (part / 0.6) ** 2 : 0.16 * Math.sin(((part - 0.6) / 0.4) * Math.PI);
				ball.at.z = seat.z + (out.z - seat.z) * drop;
			}
			if (time === 1) ball.phase = "held";
		} else if (ball.phase === "fall") {
			ball.speed.z -= GRAVITY * step;
			ball.at.addScaledVector(ball.speed, step);
			ball.colour.lerp(COLD, 1 - Math.exp(-step * 0.9));
			if (ball.at.z < SIZE) {
				ball.at.z = SIZE;
				ball.speed.z *= -0.48;
				ball.speed.x *= 0.8;
				ball.speed.y *= 0.8;
			}
		} else if (ball.phase === "gone") ball.scale = 0;
	}

	private lights(step: number) {
		const isBusy = this.list.some((ball) => ball.phase === "rush");
		this.alarm = Math.max(0, this.alarm - step * (isBusy ? 0.4 : 0.32));
		const calm = this.isStill ? 0.8 : 0.72 + Math.sin(this.clock * 1.1) * 0.14;
		this.power += ((isBusy ? 1.5 : calm) - this.power) * (1 - Math.exp(-step * 3));
		const red = Math.min(1, this.alarm * 1.6);
		const flicker = this.isStill ? 1 : 0.86 + Math.sin(this.clock * 21) * 0.14;
		this.plate.uniforms["power"]?.value.set(1, this.power * (1 - red), red * flicker * 1.25);
		this.lamp.color.set("#cfe6ff").lerp(REFUSED, red);
		this.lamp.intensity = 30 + 60 * red + 25 * this.power;
	}

	private frame(now: number) {
		const step = Math.min(LONGEST_FRAME, (now - this.last) / 1000);
		this.last = now;
		if (scrollY > innerHeight) return;
		this.clock += step;
		this.lights(step);
		const place = new Matrix4();
		const { position, color } = this.glow.geometry.attributes;
		for (const [i, ball] of this.list.entries()) {
			this.move(ball, i, step);
			const { x, y, z } = ball.at;
			place.makeScale(ball.scale, ball.scale, ball.scale).setPosition(x, y, z);
			this.balls.setMatrixAt(i, place);
			this.balls.setColorAt(i, ball.colour);
			place.setPosition(x, y, -z);
			this.twins.setMatrixAt(i, place);
			this.twins.setColorAt(i, ball.colour);
			const isHot = ball.phase === "pass" || ball.phase === "held";
			const heat = isHot
				? 1.1
				: ball.phase === "fall" && ball.colour.r > ball.colour.b * 1.5
					? Math.max(0, 0.6 - ball.time * 0.5)
					: 0;
			position?.setXYZ(i, x, y, z);
			color?.setXYZ(i, ball.colour.r * heat, ball.colour.g * heat, ball.colour.b * heat);
		}
		if (position) position.needsUpdate = true;
		if (color) color.needsUpdate = true;
		for (const one of [this.balls, this.twins]) {
			one.instanceMatrix.needsUpdate = true;
			if (one.instanceColor) one.instanceColor.needsUpdate = true;
		}
		if (!this.isStill) {
			const { x, y } = this.look;
			this.renderer.domElement.style.transform = `scale(1.03) translate(${(-x * 1.4).toFixed(2)}%, ${(-y * 1.4).toFixed(2)}%)`;
		}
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
