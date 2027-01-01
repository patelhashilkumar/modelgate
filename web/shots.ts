/** What became of one demo request. Only the key's budget counts as a refusal. No DOM. */
export type Shot = "waiting" | "ok" | "no" | "error";
export const TOO_FAST =
	"This site also limits how fast each visitor can send. Wait a minute, then press “New key”.";

const codeOf = (body: string): unknown => {
	try {
		return JSON.parse(body).error?.code;
	} catch {
		return undefined;
	}
};

/** The site's own rate limit answers 429 too, but it says nothing about the budget. */
export const isTooFast = (body: string) => codeOf(body) === "slow_down";

export function readShot(isOk: boolean, body: string): Exclude<Shot, "waiting"> {
	if (isOk) return "ok";
	return codeOf(body) === "budget_exceeded" ? "no" : "error";
}
