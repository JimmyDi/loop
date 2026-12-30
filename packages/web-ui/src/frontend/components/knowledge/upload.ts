import { isKnowledgeFile, type KnowledgePageProgress } from "../../../shared/knowledge";
import { api, ApiError } from "../../lib/api";

type Entry = {
  name: string;
  state: "waiting" | "active" | "success" | "failed";
  error?: unknown;
  progress?: KnowledgePageProgress;
};
export type UploadBatch = {
  entries: Entry[];
  phase: "processing" | "cancelling" | "rollbackFailed" | "done";
  cancel: () => void;
};

const uploadCause = (error: unknown) => {
  if (error instanceof ApiError) {
    if (error.code === "knowledge_no_text") return new Error("noText");
    if (error.code === "knowledge_text_too_large") return new Error("textLimit");
    if (error.code === "invalid_document" || error.code === "knowledge_upload_too_large")
      return new Error("format");
  }
  return error;
};

const watchProgress = (url: string, report: (progress: KnowledgePageProgress) => void) => {
  const controller = new AbortController();
  const { signal } = controller;
  const poll = async () => {
    const status = await api<{ progress?: KnowledgePageProgress }>(url, { signal }).catch(
      () => undefined,
    );
    if (signal.aborted) return;
    if (status?.progress) report(status.progress);
    timer = setTimeout(poll, 500);
  };
  let timer = setTimeout(poll, 500);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
};

export const uploadFiles = async (
  files: File[],
  maxBytes: number,
  update: (batch?: UploadBatch) => void,
) => {
  const entries: Entry[] = files.map(({ name }) => ({ name, state: "waiting" }));
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
    update({ entries: [...entries], phase: "cancelling", cancel });
  };
  const display = (phase: UploadBatch["phase"]) => update({ entries: [...entries], phase, cancel });
  const path = "/knowledge/upload?batch=";
  display("processing");
  let url: string;
  try {
    const { batch } = await api<{ batch: string }>(path + "start", { method: "POST" });
    url = path + encodeURIComponent(batch);
  } catch (error) {
    if (controller.signal.aborted) return update();
    for (const [i, file] of files.entries())
      entries[i] = { name: file.name, state: "failed", error };
    return display("done");
  }
  for (const [i, file] of files.entries()) {
    if (controller.signal.aborted) break;
    const name = file.name;
    entries[i] = { name, state: "active" };
    display("processing");
    const stop = name.toLowerCase().endsWith(".pdf")
      ? watchProgress(url, (progress) => {
          if (controller.signal.aborted || entries[i]?.progress?.page === progress.page) return;
          entries[i] = { name, state: "active", progress };
          display("processing");
        })
      : undefined;
    try {
      if (!isKnowledgeFile(name) || file.size > maxBytes) throw new Error("format");
      await api(url + "&" + new URLSearchParams({ name }), {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
        signal: controller.signal,
      });
      entries[i] = { name, state: "success" };
    } catch (error) {
      if (controller.signal.aborted) break;
      entries[i] = { name, state: "failed", error: uploadCause(error) };
    } finally {
      stop?.();
    }
  }
  if (!controller.signal.aborted) {
    display("done");
    // Completed imports are already saved. Release the server's rollback list early.
    await api(url, { method: "PUT" }).catch(() => {});
    return;
  }
  for (;;) {
    try {
      await api(url, { method: "DELETE" });
      update();
      return;
    } catch {
      const retry = Promise.withResolvers<void>();
      update({ entries: [...entries], phase: "rollbackFailed", cancel: () => retry.resolve() });
      await retry.promise;
      display("cancelling");
    }
  }
};
