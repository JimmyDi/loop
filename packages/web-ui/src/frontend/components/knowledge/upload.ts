import type { AttemptKey, Diagnostic } from "../../../shared/diagnostics";
import { attempt } from "./attempt";
import { isKnowledgeFile, type KnowledgePageProgress } from "../../../shared/knowledge";
import { api, ApiError } from "../../lib/api";

type Entry = {
  name: string;
  state: "waiting" | "active" | "success" | "failed";
  error?: unknown;
  diagnostic?: Diagnostic;
  file?: File;
  id?: string;
  retryIndex?: () => void;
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
  remember?: (id: string, attempt: AttemptKey, name: string) => void,
) => {
  const attempts = files.map((file) => ({ file, current: attempt(file) }));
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
    for (const [i, { file, current }] of attempts.entries())
      entries[i] = {
        name: file.name,
        state: "failed",
        error,
        file,
        diagnostic: await current.failure(
          error,
          error instanceof ApiError && error.code === "knowledge_models_required"
            ? error.code
            : "network",
        ),
      };
    return display("done");
  }
  for (const [i, { file, current }] of attempts.entries()) {
    if (controller.signal.aborted) break;
    const name = file.name;
    const local = !isKnowledgeFile(name)
      ? "invalid_document"
      : file.size > maxBytes
        ? "knowledge_upload_too_large"
        : undefined;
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
      if (local) throw new Error("format");
      const { id, attempt } = await api<{ id: string; attempt?: AttemptKey }>(
        url + "&" + new URLSearchParams({ name }),
        {
          method: "POST",
          headers: { ...current.headers, "Content-Type": "application/octet-stream" },
          body: file,
          signal: controller.signal,
        },
      );
      if (id && attempt) remember?.(id, attempt, name);
      entries[i] = { name, state: "success", id };
    } catch (error) {
      if (controller.signal.aborted) break;
      entries[i] = {
        name,
        state: "failed",
        error: uploadCause(error),
        file,
        diagnostic: await current.failure(error, local),
      };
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
