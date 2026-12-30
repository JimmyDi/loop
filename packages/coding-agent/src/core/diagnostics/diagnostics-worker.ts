import { parentPort, workerData } from "node:worker_threads";
import { DailyFiles, dayOf } from "./daily-files.ts";
import { History } from "./history.ts";
import type { PersistenceReply, PersistenceRequest, Restored } from "./persistence.ts";

const files = new DailyFiles(workerData.root);

const restore = (now: number): Restored => {
  const history = new History();
  let lines = 0;
  let compact = false;
  const repair = files.read(now, (day, line) => {
    lines++;
    try {
      const data = JSON.parse(line);
      history.restore(now, day, data);
      if (data.result !== "failed") compact = true;
    } catch {
      compact = true;
    }
  });
  for (const checkpoint of files.readCheckpoints()) {
    try {
      history.restoreCheckpoint(now, dayOf(now), checkpoint);
    } catch {
      // One malformed checkpoint cannot hide other interrupted attempts.
    }
  }
  const pruned = history.prune(now);
  return { history, lines, compact: compact || repair || pruned || lines > history.failureCount() };
};

const execute = (request: PersistenceRequest): PersistenceReply => {
  if (request.type === "load") return { ok: true, restored: restore(request.now) };
  if (request.type === "clear") {
    files.replace(new Map());
    files.saveCheckpoints("", true);
    return { ok: true };
  }
  const days = new Map<string, string>();
  for (const { day, row, links } of request.failures) {
    const line = JSON.stringify({ ...row, links });
    days.set(day, (days.get(day) ?? "") + line + "\n");
  }
  if (request.type === "replace") files.replace(days);
  else for (const [day, text] of days) files.appendSync(day, text);
  files.saveCheckpoints(request.checkpoints.length ? JSON.stringify(request.checkpoints) : "");
  return { ok: true };
};

// A single port and synchronous operations in this thread keep writes and clears ordered.
parentPort!.on("message", (request: PersistenceRequest) => {
  try {
    parentPort!.postMessage(execute(request));
  } catch {
    parentPort!.postMessage({ ok: false } satisfies PersistenceReply);
  }
});
