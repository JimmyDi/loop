import { createTypedTraceRecord, defineTraceEvent, defineTraceSchema } from "@loop/telemetry";

const expected = {
  timeout: ["timed-out", 1, 0, 0, 2],
  compaction: ["compacted", 0, 0, 0, 1],
  cancel: ["cancelled", 1, 0, 0, 1],
  deny: ["rejected", 1, 0, 1, 2],
  unknown: ["unknown", 1, 1, 0, 2],
} as const;

export type Scenario = keyof typeof expected;

type Usage = { tokens: number; costUsd: number };

const schema = defineTraceSchema({
  version: 1,
  events: {
    dispatch: defineTraceEvent<Record<string, never>>("Tool entered"),
    effect: defineTraceEvent<Record<string, never>>("Synthetic effect applied"),
    decision: defineTraceEvent<Record<string, never>>("Host submitted a decision"),
    model: defineTraceEvent<Usage>("Fixture response usage"),
  },
});

export const collect = (id: Scenario) => {
  const counts = { dispatch: 0, effect: 0, decision: 0, model: 0 };
  let tokens = 0;
  let costUsd = 0;
  const record = createTypedTraceRecord(schema, ({ type, data }) => {
    counts[type as keyof typeof counts]++;
    if (type === "model") {
      const usage = data as Usage;
      tokens += usage.tokens;
      costUsd += usage.costUsd;
    }
  });
  const finish = (outcome: string, durationMs: number) => {
    const [status, dispatch, effect, decision, model] = expected[id];
    const passed =
      outcome === status &&
      counts.dispatch === dispatch &&
      counts.effect === effect &&
      counts.decision === decision &&
      counts.model === model;
    return { id, outcome, passed, ...counts, tokens, costUsd, durationMs };
  };
  return { record, finish };
};

type Row = ReturnType<ReturnType<typeof collect>["finish"]>;

export const summarize = (rows: Row[]) => ({
  rows,
  completionRate: rows.filter((row) => row.passed).length / rows.length,
  interventions: rows.reduce((sum, row) => sum + row.decision, 0),
  durationMs: rows.reduce((sum, row) => sum + row.durationMs, 0),
  tokens: rows.reduce((sum, row) => sum + row.tokens, 0),
  costUsd: rows.reduce((sum, row) => sum + row.costUsd, 0),
});

// Fixture-only policy. Each first attempt loses its acknowledgement.
export const simulateResume = (operationIds: readonly string[]) => {
  const unknown = new Set<string>();
  let executions = 0;
  let blocked = 0;
  for (const id of operationIds) {
    if (unknown.has(id)) {
      blocked++;
      continue;
    }
    executions++;
    unknown.add(id);
  }
  return { executions, blocked };
};
