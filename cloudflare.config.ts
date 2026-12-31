import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => ({
	worker: {
		name: "modelgate",
		compatibilityDate: "2026-12-17",
		entrypoint,
		observability: { enabled: true, logs: { enabled: true } },
		env: {
			// Only for `cf dev --mode bench` on your own computer. A normal build never contains these.
			...(mode === "bench" && {
				ADMIN_TOKEN: bindings.text("local-bench-only"),
				GROQ_API_KEY: bindings.text("not-a-real-key"),
				GROQ_URL: bindings.text("http://localhost:9911/v1"),
			}),
			// Generous, because the demo itself fires 200 requests at once.
			VISITOR_LIMIT: bindings.rateLimit({
				namespace: "7501",
				simple: { limit: 900, period: 60 },
			}),
		},
		exports: {
			BudgetLedger: exports.durableObject({ storage: "sqlite" }),
			DemoGate: exports.durableObject({ storage: "sqlite" }),
		},
	},
}));
