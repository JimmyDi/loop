import { useReducer, useCallback, useEffect, useRef } from "react";
import { type AttemptKey, type Diagnostic, fresh } from "../../../shared/diagnostics";
import type { LibraryIndexStatus } from "../../../shared/knowledge";
import { newTraceId } from "./attempt";
import { hasDesktopBrowser } from "../../lib/desktop-browser";
import { api, ApiError } from "../../lib/api";
import type { UploadBatch } from "./upload";

type Row = LibraryIndexStatus & { name: string };
const lookup = async (
  { id, name }: Row,
  expected: AttemptKey | undefined,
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
    (expected && expected.traceId !== diagnostic.traceId)
  )
    return;
  return { id, name, state: "failed" as const, diagnostic, retryIndex: () => retry(id) };
};
export const useIndexDiagnostics = (
  rows: Row[],
  batch: UploadBatch | undefined,
  show: (value?: UploadBatch) => void,
  retry: (id: string) => void,
) => {
  const [revision, refresh] = useReducer((count: number) => count + 1, 0);
  const pending = useRef(new Map<string, AttemptKey>());
  const known = useRef(new Map<string, AttemptKey>());
  const automatic = useRef<AbortController | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);
  const open = async (row: Row) => {
    automatic.current?.abort();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const entry = await lookup(
      row,
      known.current.get(row.id),
      (id) => action.current(id),
      controller.signal,
    );
    if (!controller.signal.aborted)
      show({
        phase: "done",
        cancel: () => {},
        entries: [
          entry ?? { id: row.id, name: row.name, state: "failed", error: new Error("expired") },
        ],
      });
  };
  useEffect(() => {
    return () => request.current?.abort();
  }, [rows, batch]);
  const action = useRef(retry);
  action.current = retry;
  const remember = useCallback((id: string, attempt: AttemptKey) => {
    automatic.current?.abort();
    request.current?.abort();
    known.current.set(id, attempt);
    pending.current.set(id, attempt);
    refresh();
  }, []);
  useEffect(() => {
    if (!revision) return;
    if (batch && batch.phase !== "done") return;
    const abort = new AbortController();
    automatic.current = abort;
    const failed = rows.filter((row) => {
      if (row.ready) {
        pending.current.delete(row.id);
        known.current.delete(row.id);
      }
      return row.embedding?.failed && pending.current.has(row.id);
    });
    if (!failed.length) return;
    const check = async () => {
      const entries: UploadBatch["entries"] = [];
      for (const row of failed) {
        const expected = pending.current.get(row.id);
        if (!expected) continue;
        const entry = await lookup(row, expected, (id) => action.current(id), abort.signal);
        if (abort.signal.aborted) return;
        if (entry && pending.current.get(row.id) === expected) entries.push(entry);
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
  const restart = async (id: string, update: (status: LibraryIndexStatus) => void) => {
    automatic.current?.abort();
    request.current?.abort();
    pending.current.delete(id);
    known.current.delete(id);
    try {
      const { attempt, ...status } = await api<
        Omit<LibraryIndexStatus, "id"> & { attempt?: AttemptKey }
      >("/knowledge", {
        method: "POST",
        headers: {
          "x-loop-trace": newTraceId(),
          "x-loop-client": hasDesktopBrowser() ? "desktop" : "web",
        },
        body: JSON.stringify({ action: "retryIndex", id }),
      });
      if (attempt) remember(id, attempt);
      show(undefined);
      update({ id, ...status });
    } catch (error) {
      const diagnostic = error instanceof ApiError ? error.diagnostic : undefined;
      const name =
        rows.find((row) => row.id === id)?.name ??
        batch?.entries.find((entry) => entry.id === id)?.name;
      if (!name || diagnostic?.result !== "failed" || !fresh(diagnostic)) {
        show(undefined);
        throw error;
      }
      known.current.set(id, { traceId: diagnostic.traceId });
      show({
        phase: "done",
        cancel: () => {},
        entries: [{ id, name, state: "failed", diagnostic, retryIndex: () => action.current(id) }],
      });
      throw error;
    }
  };
  return { remember, open, restart };
};
