import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KnowledgeLibrary } from "@loop/coding-agent";
import { test, expect, vi } from "vitest";
import { knowledgeBatches } from "./knowledge-batch";

test("rollback waits for a racing insert and preserves existing documents with the same name", async () => {
  const dir = await mkdtemp(join(tmpdir(), "knowledge-batch-"));
  try {
    const library = new KnowledgeLibrary(dir);
    const old = library.add("same.txt", "before");
    const run = knowledgeBatches();
    const add = async () => ({ id: library.add("same.txt", "during") });
    const started = await run(library, "start", "POST", add);
    if (!started || !("batch" in started) || !started.batch) throw new Error("missing batch");
    const key = started.batch;
    await run(library, key, "POST", add);
    const pending = run(library, key, "POST", async (signal, report) => {
      report(2, 4);
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      return add();
    });
    expect(await run(library, key, "GET", add)).toEqual({ progress: { page: 2, total: 4 } });
    const remove = vi.spyOn(library, "remove").mockImplementationOnce(() => {
      throw new Error("busy");
    });
    await expect(run(library, key, "DELETE", add)).rejects.toThrow("busy");
    await pending;
    await run(library, key, "DELETE", add);
    await run(library, key, "DELETE", add);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove.mock.calls[1]?.[0]).toHaveLength(2);
    expect(library.list().map((d) => d.id)).toEqual([old]);
    await expect(run(library, key, "POST", add)).rejects.toMatchObject({ status: 404 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
