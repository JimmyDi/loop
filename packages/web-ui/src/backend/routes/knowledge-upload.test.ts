import { KnowledgeLibrary } from "@loop/coding-agent";
import { test, expect, vi } from "vitest";
import { knowledgeUploads } from "./knowledge-upload";

test("background PDF imports expose page progress and permit cancellation after upload", async () => {
  const library = new KnowledgeLibrary();
  const uploads = knowledgeUploads();
  const url = new URL("http://localhost/api/knowledge/upload?name=scan.pdf&progress=1");
  const post = () =>
    uploads(
      library,
      new Request(url, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: "scan",
      }),
      url,
    );
  const observe = (job: string, method = "GET") => {
    const status = new URL("?job=" + job, url);
    return uploads(library, new Request(status, { method }), status);
  };
  const id = crypto.randomUUID();
  const work = Promise.withResolvers<typeof id>();
  const cancelled = vi.fn();
  vi.spyOn(library, "importFile")
    .mockImplementationOnce(async (_name, _bytes, signal, progress) => {
      progress!(1, 3);
      progress!(2, 3);
      signal.addEventListener("abort", cancelled);
      return work.promise;
    })
    .mockImplementationOnce(async (_name, _bytes, signal, progress) => {
      progress!(1, 2);
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => {
          cancelled();
          reject(signal.reason);
        }),
      );
    });
  const first = await post();
  if (!first || !("job" in first)) throw new Error("Expected job");
  expect(await observe(first.job)).toMatchObject({ page: 2, total: 3 });
  work.resolve(id);
  await vi.waitFor(async () => expect(await observe(first.job)).toEqual({ id }));
  const second = await post();
  if (!second || !("job" in second)) throw new Error("Expected job");
  await observe(second.job, "DELETE");
  expect(cancelled).toHaveBeenCalledTimes(1);
  await expect(observe(second.job)).rejects.toMatchObject({ status: 404 });
});
