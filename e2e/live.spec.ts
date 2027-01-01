import { expect, test } from "@playwright/test";

test("200 requests at once never pass the budget, on a small phone", async ({ page }) => {
	await page.goto("/");
	const fire = page.getByRole("button", { name: "Fire 200 requests at once" });
	await expect(fire).toBeEnabled();
	await fire.click();
	await expect(page.getByRole("status")).toContainText("10 answered, 190 refused", {
		timeout: 30_000,
	});
	// The balance arrives by itself, a moment after the last answer.
	await expect(page.getByRole("status")).not.toContainText(/Spent 0(?:\.0+)? p/, {
		timeout: 15_000,
	});
	const [, spent, limit] = /Spent ([\d.]+) p of ([\d.]+) p/.exec(
		await page.getByRole("status").innerText(),
	) ?? ["", "", ""];
	expect(Number(spent)).toBeGreaterThan(0);
	expect(Number(spent)).toBeLessThanOrEqual(Number(limit));
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
	);
	expect(overflow).toBe(0);
});

test("provider B answers while provider A is broken", async ({ page }) => {
	await page.goto("/");
	await page.getByLabel("Break provider A").check();
	await page.getByRole("button", { name: "Send one" }).click();
	await expect(page.getByRole("status")).toContainText("1 answered", { timeout: 15_000 });
	await expect(page.getByRole("cell", { name: "fake-b" })).toBeVisible();
});

test("a broken connection is reported as failed, not as refused", async ({ page }) => {
	await page.route("**/v1/chat/completions", (route) => route.fulfill({ status: 500, body: "{}" }));
	await page.goto("/");
	await page.getByRole("button", { name: "Send one" }).click();
	const verdict = page.getByRole("status");
	await expect(verdict).toContainText("0 answered, 0 refused, 1 failed", { timeout: 15_000 });
	await expect(verdict).not.toHaveClass(/good/);
});

test("every heading can be read after scrolling to it, and nothing breaks on the way", async ({
	page,
}) => {
	const errors: Array<string> = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.goto("/");
	const headings = page.locator("main h2:visible");
	for (let i = 0; i < (await headings.count()); i += 1) {
		const heading = headings.nth(i);
		await heading.evaluate((box) => box.scrollIntoView({ block: "center", behavior: "instant" }));
		const faintest = () =>
			heading.evaluate((box) => {
				let least = 1;
				for (const part of [box, ...box.querySelectorAll("*")]) {
					const { opacity, scale, transform } = getComputedStyle(part);
					least = Math.min(least, Number(opacity));
					if (scale === "0" || /^matrix\(0, 0, 0, 0/.test(transform)) least = 0;
				}
				return least;
			});
		await expect.poll(faintest, { timeout: 6000 }).toBeGreaterThan(0.95);
	}
	expect(errors).toEqual([]);
});

test("a demo key that cannot be made is explained, and can be tried again", async ({ page }) => {
	await page.route("**/demo/key", (route) => route.fulfill({ status: 500, body: "no" }), {
		times: 1,
	});
	await page.goto("/");
	await expect(page.getByRole("status")).toContainText("could not be made");
	await page.getByRole("button", { name: "New key" }).click();
	await expect(page.getByRole("button", { name: "Send one" })).toBeEnabled();
});

test("an address with a section opens at that section", async ({ page }) => {
	await page.goto("/#use");
	await expect(page.locator("#use h2")).toBeInViewport();
});
