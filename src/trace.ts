/**
 * The only file that knows OpenTelemetry's names for AI calls. The GenAI conventions are still
 * "in development", so expect these names to change: https://opentelemetry.io/docs/specs/semconv/gen-ai/
 */
import type { CallEvent } from "./ledger.ts";

const NANOS_PER_MS = "000000";
const OK = 1;
const ERROR = 2;

const text = (key: string, value: string) => ({ key, value: { stringValue: value } });
// OTLP sends whole numbers as strings.
const whole = (key: string, value: number) => ({ key, value: { intValue: String(value) } });

export function toOtlp(event: CallEvent) {
	return {
		resourceSpans: [
			{
				resource: { attributes: [text("service.name", "modelgate")] },
				scopeSpans: [
					{
						scope: { name: "modelgate", version: "1.0.0" },
						spans: [
							{
								traceId: event.id,
								spanId: event.id.slice(0, 16),
								name: `chat ${event.model}`,
								kind: 3,
								startTimeUnixNano: `${event.at}${NANOS_PER_MS}`,
								endTimeUnixNano: `${event.at + event.ms}${NANOS_PER_MS}`,
								status: { code: event.status === "error" ? ERROR : OK },
								attributes: [
									text("gen_ai.operation.name", "chat"),
									text("gen_ai.provider.name", event.provider),
									text("gen_ai.request.model", event.model),
									whole("gen_ai.usage.input_tokens", event.inputTokens),
									whole("gen_ai.usage.output_tokens", event.outputTokens),
									text("modelgate.status", event.status),
									whole("modelgate.attempts", event.attempts),
									whole("modelgate.cost.micro_rupees", event.cost),
								],
							},
						],
					},
				],
			},
		],
	};
}

/** Sends one span. A viewer that is down must never affect an answer. */
export async function sendTrace(event: CallEvent, url: string | undefined): Promise<void> {
	if (!url) {
		return;
	}
	try {
		await fetch(`${url}/v1/traces`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(toOtlp(event)),
		});
	} catch (error) {
		console.warn("trace was not sent", String(error));
	}
}
