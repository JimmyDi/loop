import { useReducer, useCallback, useEffect, useRef } from "react";
import { type AttemptKey, type Diagnostic, fresh } from "../../../shared/diagnostics";
import type { LibraryIndexStatus } from "../../../shared/knowledge";
import { newTraceId } from "./attempt";
import { hasDesktopBrowser } from "../../lib/desktop-browser";
import { api, ApiError } from "../../lib/api";
import type { UploadBatch } from "./upload";

const statusBatchSize = 500;

const lookup = async (
  id: string,
  name: string,
  expected: AttemptKey,
  retry: (id: string) => void,
  signal: AbortSignal,
) => {
  const diagnostic = await api<Diagnostic | null>("/diagnostics/current", {
    method: "POST",
    body: JSON.stringify({ documentId: id, expected }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  }).catch(() => null);
  if (
    signal.aborted ||
    diagnostic?.result !== "failed" ||
    !fresh(diagnostic) ||
    expected.traceId !== diagnostic.traceId
  )
    return;
  return { id, name, state: "failed" as const, diagnostic, retryIndex: () => retry(id) };
};
export const useIndexDiagnostics = (
  rows: LibraryIndexStatus[] | undefined,
  batch: UploadBatch | undefined,
  show: (value?: UploadBatch) => void,
  retry: (id: string) => void,
) => {
  const [revision, refresh] = useReducer((count: number) => count + 1, 0);
  const pending = useRef(new Map<string, { expected: AttemptKey; name: string }>());
  const automatic = useRef<AbortController | undefined>(undefined);
  const action = useRef(retry);
  action.current = retry;
  const remember = useCallback((id: string, expected: AttemptKey, name: string) => {
    automatic.current?.abort();
    pending.current.set(id, { expected, name });
    refresh();
  }, []);
  useEffect(() => {
    if (!revision || !rows || !pending.current.size || (batch && batch.phase !== "done")) return;
    const abort = new AbortController();
    automatic.current = abort;
    const check = async () => {
      const statuses = new Map<string, LibraryIndexStatus>(rows.map((row) => [row.id, row]));
      // A failure can finish before the first page loads. Check only imports missing from it.
      const missing = [...pending.current.keys()].filter((id) => !statuses.has(id));
      for (let i = 0; i < missing.length; i += statusBatchSize) {
        const ids = missing.slice(i, i + statusBatchSize);
        const results = await api<LibraryIndexStatus[]>("/knowledge", {
          method: "POST",
          body: JSON.stringify({ action: "indexStatus", ids }),
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30_000)]),
        }).catch(() => undefined);
        if (abort.signal.aborted || !results) return;
        for (const status of results) statuses.set(status.id, status);
      }
      const entries: UploadBatch["entries"] = [];
      for (const [id, { name, expected }] of pending.current) {
        const status = statuses.get(id);
        if (!status || status.ready) {
          pending.current.delete(id);
          continue;
        }
        if (!status.embedding?.failed) continue;
        const entry = await lookup(id, name, expected, (id) => action.current(id), abort.signal);
        if (abort.signal.aborted) return;
        if (entry) entries.push(entry);
      }
      if (!entries.length) return;
      for (const entry of entries) pending.current.delete(entry.id!);
      const replaced = new Map(entries.map((entry) => [entry.id, entry]));
      const previous =
        batch?.entries.map((entry) =>
          entry.id && replaced.has(entry.id) ? replaced.get(entry.id)! : entry,
        ) ?? [];
      show({
        phase: "done",
        cancel: () => {},
        entries: [...previous, ...entries.filter((entry) => !previous.includes(entry))],
      });
    };
    void check();
    return () => abort.abort();
  }, [rows, batch, show, revision]);
  const restart = async (id: string) => {
    const name = batch?.entries.find((entry) => entry.id === id)?.name;
    automatic.current?.abort();
    pending.current.delete(id);
    try {
      const { attempt } = await api<{ attempt?: AttemptKey }>("/knowledge", {
        method: "POST",
        headers: {
          "x-loop-trace": newTraceId(),
          "x-loop-client": hasDesktopBrowser() ? "desktop" : "web",
        },
        body: JSON.stringify({ action: "retryIndex", id }),
      });
      if (attempt && name) remember(id, attempt, name);
      show(undefined);
    } catch (error) {
      const diagnostic = error instanceof ApiError ? error.diagnostic : undefined;
      if (!name || diagnostic?.result !== "failed" || !fresh(diagnostic)) {
        show(undefined);
        throw error;
      }
      show({
        phase: "done",
        cancel: () => {},
        entries: [{ id, name, state: "failed", diagnostic, retryIndex: () => action.current(id) }],
      });
      throw error;
    }
  };
  return { remember, restart };
};
