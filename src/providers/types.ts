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
export type Part = { text: string } | { usage: Usage };

export type Provider = {
	name: string;
	/** The price table's name for the model this provider runs. */
	model: string;
	call(request: ChatRequest, signal: AbortSignal): AsyncIterable<Part>;
};
