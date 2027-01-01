import { expect, test } from "vitest";
import { plan } from "../web/flow.ts";

for (const [width, height] of [
	[1150, 440],
	[330, 400],
] as const) {
	test(`the picture fits a stage of ${width} by ${height}`, () => {
		const { home, seats, size, limit, isTall } = plan(width, height, 200, 10);
		expect(home.length).toBe(200);
		expect(seats.length).toBe(10);
		for (const { x, y } of [...home, ...seats]) {
			expect(x).toBeGreaterThanOrEqual(size * 0.9);
			expect(x).toBeLessThanOrEqual(width - size * 0.9);
			expect(y).toBeGreaterThanOrEqual(size * 0.9);
			expect(y).toBeLessThanOrEqual(height - size * 0.9);
		}
		// Requests stand before the limit, and paid calls behind it.
		const along = isTall ? "y" : "x";
		expect(Math.max(...home.map((spot) => spot[along]))).toBeLessThan(limit.a[along]);
		expect(Math.min(...seats.map((spot) => spot[along]))).toBeGreaterThan(limit.a[along]);
	});
}
