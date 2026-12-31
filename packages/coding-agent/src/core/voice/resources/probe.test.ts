import { expect, test } from "vitest";
import { DiagnosticStore } from "../../diagnostics/store";
import { probeVoiceEngine } from "./probe";

test("preserves a missing executable code without recording its path", async () => {
  const trace = new DiagnosticStore().start({ module: "voice" });
  trace.enter("activation");
  await probeVoiceEngine(
    import.meta.dirname,
    { id: "test", name: "Engine", kind: "engine", version: "1", license: "MIT", files: [] },
    "missing-private-marker",
  ).catch((error) => trace.fail(error));
  expect(trace.summary()?.causes).toEqual(["voice_engine_probe_failed", "ENOENT"]);
  expect(JSON.stringify(trace.summary())).not.toContain("private-marker");
});
