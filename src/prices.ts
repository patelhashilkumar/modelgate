import table from "../prices.json" with { type: "json" };

/** Micro-rupees per token. Dollars per million tokens times rupees per dollar gives exactly that. */
export type Price = { input: number; output: number };

const models = new Map(
	Object.entries(table.models).map(([model, { input, output }]): [string, Price] => [
		model,
		{ input: input * table.rupees_per_dollar, output: output * table.rupees_per_dollar },
	]),
);

export const price = (model: string): Price | null => models.get(model) ?? null;

/** The cost of a call in whole micro-rupees, always rounded up. */
export function rupees(
	{ input, output }: Price,
	inputTokens: number,
	outputTokens: number,
): number {
	// Rounding first to a millionth hides noise such as 3.0000000000000004, which would round up to 4.
	return Math.ceil(Number((input * inputTokens + output * outputTokens).toFixed(6)));
}
