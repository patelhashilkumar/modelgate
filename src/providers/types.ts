export type Message = { role: "system" | "user" | "assistant"; content: string };
export type ChatRequest = {
	messages: Array<Message>;
	max_tokens: number;
	temperature?: number;
	top_p?: number;
	stop?: string | Array<string>;
	seed?: number;
};
export type Usage = { input: number; output: number };
/** Why an answer ended. "length" means it was cut off at max_tokens. */
export type Finish = "stop" | "length" | "content_filter";
export type Part = { text: string } | { usage: Usage } | { finish: Finish };

/** The provider refused this request itself, so trying again or resting the provider would not help. */
export class RequestRefused extends Error {
	override readonly name = "RequestRefused";
}

export type Provider = {
	name: string;
	/** The price table's name for the model this provider runs. */
	model: string;
	call(request: ChatRequest, signal: AbortSignal): AsyncIterable<Part>;
};
