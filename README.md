<div align="center">

<a href="https://modelgate.your-people.workers.dev"><img src="docs/demo.gif" width="800" alt="200 steel balls, one for each request, rush at a huge steel ring. Exactly 10 get through, and the ring turns red"></a>

# ModelGate

**A gateway for AI models that holds each key to an exact budget, even when hundreds of requests arrive at once.**

<a href="https://modelgate.your-people.workers.dev"><img alt="Open the live site" src="https://img.shields.io/badge/live_site-open-3a4a66?style=for-the-badge"></a>

<a href="https://github.com/patelhashilkumar/modelgate/actions/workflows/ci-deploy.yml"><img alt="Tests" src="https://github.com/patelhashilkumar/modelgate/actions/workflows/ci-deploy.yml/badge.svg"></a>
<img alt="API: OpenAI compatible" src="https://img.shields.io/badge/API-OpenAI%20compatible-3a4a66">
<img alt="built with: Durable Objects" src="https://img.shields.io/badge/built%20with-Durable%20Objects-3a4a66">
<img alt="tests: 48" src="https://img.shields.io/badge/tests-48-3a4a66">
<img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-555">

<a href="#results">Results</a> &nbsp;•&nbsp; <a href="#how-it-works">How it works</a> &nbsp;•&nbsp; <a href="#what-fails">What fails</a> &nbsp;•&nbsp; <a href="#run-it">Run it</a>

</div>

| **10 of 200** | **200 of 200** | **100 of 100** |
| :---: | :---: | :---: |
| parallel calls accepted, on a budget for 10 | accepted by a simple database counter | requests served while one provider was down |

**Try it:** open the site and press "Fire 200 requests at once". Every ball is a real request, and only an accepted one gets through the ring.

[Cloudflare's AI Gateway](https://developers.cloudflare.com/ai-gateway/features/policies/) says its budgets "can be exceeded slightly", because it records a cost only after the call has finished. ModelGate solves that one problem.

## Results

| Measure | Result |
| --- | --- |
| 200 parallel calls on a budget for 10: ModelGate | 10 accepted, 10 paid for |
| The same against a simple database counter | **200 accepted, 20 times the budget** |
| Requests served while provider A was down | 100 of 100 |
| Median time through ModelGate, local | 37.3 ms, of which 22.8 ms is the local dev server answering an empty request |
| 95th percentile, local | 45.0 ms, of which 29.0 ms is the dev server |
| Wrong answers from a similar-meaning cache, of 100 traps | 50 at a likeness of 0.9, for 15 useful hits of 100 |

Measured on an AMD Ryzen 9 7940HS laptop running Windows, with every part on that one computer. Files are in [`results/`](results). Repeat them with `npm run results` (part 4 needs [Ollama](https://ollama.com) and `ollama pull all-minilm`).

## How it works

<img src="docs/how.svg" alt="Each call first sets aside the most it could cost, then goes to provider 1, or to provider 2 if that fails. Afterwards the real cost is charged.">

1. **Reserve.** Before a call, set aside the most it could cost: at least one token for each byte sent, plus `max_tokens`.
2. **Settle.** Afterwards, charge the real cost and free the rest. If the real cost is unknown, charge the full reservation.
3. **One at a time.** Each key has its own small database (a Durable Object) that handles requests strictly in order, so two requests can never spend the same money.

If a provider fails before its first token, the next one takes over: one retry after a random delay, and a 30 second rest after three failures. After the first token, the caller gets an error, because switching would mix two models' answers.

## What fails

1. **It refuses calls that would have fitted.** The reservation is the worst case, so a key with little left is refused even when the real answer would have been short. "Say hello" with `max_tokens: 50` reserves far more than it usually costs. That is the price of never overspending.
2. **A similar-meaning cache gives wrong answers.** "Train fare from Surat to Mumbai" and "from Mumbai to Surat" score 0.998 alike. ModelGate only caches identical requests, only when asked (`x-cache: on`), and separately for each key.
3. **A client that hangs up pays in full.** When a connection closes in the middle of a stream, the provider's token count never arrives, so the whole reservation is charged.

A provider that times out before its first token may still have done some work that this budget does not see, if another provider then answers.

**In production, use a ready-made gateway** unless you need strict budgets.

## Run it

```sh
npm run setup
```

That installs everything and starts it on your computer with the fake models. To use real ones, set the secrets named in [`.env.example`](.env.example) with `npx cf workers secrets update <NAME> --worker modelgate`, make a key with `POST /admin/keys`, and call the model `chat`.

Spans go to any OpenTelemetry viewer when `OTLP_URL` is set. The names follow the GenAI conventions, which are still in development, so they live in one file: [`src/trace.ts`](src/trace.ts).

## Where things are

| Folder | What is in it |
| --- | --- |
| [`src/`](src) | The gateway. `ledger.ts` keeps the budget |
| [`web/`](web) | The demo page. `gate.ts` lights the steel ring and draws the balls |
| [`bench/`](bench) | The measurements |
| [`test/`](test) | Tests, some with random orders of calls |
| [`results/`](results) | Every number in this file |

## Limits and privacy

- Costs are notional. [`prices.json`](prices.json) has the prices, sources and date.
- Prompts and answers are not logged. Counts, cost, time and status are. The optional cache keeps answers for one hour, inside that key's own database.
- Only a hash of each key is stored.
- The real providers' adapter is tested against recorded wire format, not yet against live Groq, Gemini or Workers AI accounts.

MIT licence.

Font: Saira by Omnibus-Type (OFL). The pictures on the page are made with [Blender](https://www.blender.org) by the script in [`scripts/scene/`](scripts/scene). 3D scene: [three.js](https://threejs.org) (MIT). Movement: [Motion](https://motion.dev) and smooth scrolling by [Lenis](https://github.com/darkroomengineering/lenis) (both MIT).

---

**More projects:** [FundFacts](https://github.com/patelhashilkumar/fundfacts) · [OrderTuner](https://github.com/patelhashilkumar/ordertuner) · [BolSeva](https://github.com/patelhashilkumar/bolseva) · [DemandOps](https://github.com/patelhashilkumar/demandops) · [InjectLab](https://github.com/patelhashilkumar/injectlab) · [SignBridge](https://github.com/patelhashilkumar/signbridge)
