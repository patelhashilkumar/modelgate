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
