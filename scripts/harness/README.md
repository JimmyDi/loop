# Offline harness baseline

From the workspace root with Node.js 24+ and workspace dependencies installed, run

```bash
pnpm eval:offline
```

Vitest prints one JSON line alongside its test summary and exits nonzero on regression.
Each case uses a fresh in-memory [SDK session](../../packages/coding-agent/src/index.ts).
The [test fixtures](baseline.test.ts) inject fixed model streams and a counter-only tool.
No provider, repository task, external service or persisted session is needed.

| Case | Expected observation | Tool entries | Effects | Decisions | Responses |
| --- | --- | ---: | ---: | ---: | ---: |
| timeout | Unanswered 10 ms approval expires with timed-out | 1 | 0 | 0 | 2 |
| compaction | Manual summary retains the second message and preserves both originals | 0 | 0 | 0 | 1 |
| cancel | Abort during tool execution rejects the prompt and settles as cancelled | 1 | 0 | 0 | 1 |
| deny | Host rejection settles approval and pairs the tool error | 1 | 0 | 1 | 2 |
| unknown | After a synthetic effect the tool throws, leaving one paired error during continuation | 1 | 1 | 0 | 2 |

The [collector](baseline.ts) uses the [telemetry package](../../packages/telemetry/src/index.ts)
typed event recorder with an in-memory sink. In observed.rows, dispatch, effect, decision and
model count the last four columns. completionRate is the fraction of five cases meeting their
expected contracts, including expected failures. interventions counts accepted scripted host
decisions. Each synthetic response reports 12 tokens and USD 0.002, yielding 96 tokens and
USD 0.016 for a passing run. No charge is incurred. durationMs sums local monotonic time
from prompt or compaction start through verification, excluding setup and disposal. Timing
varies with scheduling and has no pass threshold.

The timeout covers approval waiting only. The fixture itself gates the synthetic effect on
approval. The unknown case observes one live prompt with a scripted continuation that does
not request the tool again. The SDK exposes a tool error without a durable unknown-outcome
replay contract. The separate simulated result models a lost acknowledgement and two more
attempts with the same operation ID, expecting one execution and two blocked attempts.
It is excluded from completionRate. Crash recovery, repeated model requests for the same
operation, production tool enforcement and real repository workloads remain unverified.
