import { expect, test } from "vitest";
import { isTooFast, readShot } from "../web/shots.ts";

const answer = (code: string) => JSON.stringify({ error: { code, message: "" } });

test("only the budget counts as a refusal", () => {
	expect(readShot(true, "{}")).toBe("ok");
	expect(readShot(false, answer("budget_exceeded"))).toBe("no");
	expect(readShot(false, answer("slow_down"))).toBe("error");
	expect(readShot(false, "<html>")).toBe("error");
	expect(readShot(false, "")).toBe("error");
});

test("the site's own speed limit is told apart", () => {
	expect(isTooFast(answer("slow_down"))).toBe(true);
	expect(isTooFast(answer("budget_exceeded"))).toBe(false);
});
