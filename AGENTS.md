# ModelGate

Spec: `PLAN.md`.

| Task | Command |
| --- | --- |
| Install and run | `npm run setup` |
| Test | `npm test` |
| Lint and types | `npm run check` |
| Repeat the measurements | `npm run results` |
| Deploy | `npm run build && npx cf deploy --prebuilt`, or push to `main` once the GitHub secrets are set |

## Rules

- `spent + reserved` never passes the limit. `test/ledger.test.ts` proves it; run it before and after any change to `src/ledger.ts`.
- No `await` between reading and writing a balance.
- Money is whole micro-rupees. Round costs up. An unknown cost is the full reservation.
- Spend nothing: no card, trial or paid plan. Touch only the Worker named `modelgate`.
- Test first. Small commits. Pin versions. No keys in code, logs or git.
- Every number in the README comes from `results/`.
