import { useEffect, useLayoutEffect, useRef } from "react";
import { type Diagnostic, fresh, report } from "../../shared/diagnostics";
import { api } from "./api";

const channel = "loop-diagnostics-cleared";

const openChannel = () => {
  try {
    return new BroadcastChannel(channel);
  } catch {
    return undefined;
  }
};

// Keep one channel per window, even when the settings list contains hundreds of rows.
const subscribers = new Set<() => void>();
const cleared = new WeakSet<Diagnostic>();
export const wasCleared = (row: Diagnostic) => cleared.has(row);
let listener: BroadcastChannel | undefined;
const subscribe = (callback: () => void) => {
  subscribers.add(callback);
  if (subscribers.size === 1) {
    listener = openChannel();
    if (listener)
      listener.onmessage = () => {
        for (const subscriber of subscribers) subscriber();
      };
  }
  return () => {
    subscribers.delete(callback);
    if (!subscribers.size) {
      listener?.close();
      listener = undefined;
    }
  };
};

export const watchDiagnosticClear = (records: () => Diagnostic[], invalidate?: () => void) =>
  subscribe(() => {
    for (const record of records()) cleared.add(record);
    invalidate?.();
  });

export const announceClear = () => {
  const sender = openChannel();
  if (!sender) return;
  sender.postMessage(null);
  sender.close();
};

export const loadDiagnostics = (id?: string, signal?: AbortSignal) =>
  api<Diagnostic[]>("/diagnostics?revision=1" + (id ? "&id=" + encodeURIComponent(id) : ""), {
    signal,
    cache: "no-store",
  });

const verify = async (rows: Diagnostic[], documentId?: string) => {
  const first = rows[0];
  if (!first || !rows.every(fresh)) return false;
  const signal = AbortSignal.timeout(5000);
  const latest = documentId
    ? [
        await api<Diagnostic | null>("/diagnostics/current", {
          method: "POST",
          signal,
          body: JSON.stringify({ documentId, expected: { traceId: first.traceId } }),
        }),
      ]
    : await loadDiagnostics(rows.length === 1 ? first.traceId : undefined, signal);
  const byId = new Map(latest.map((row) => [row?.traceId, row]));
  return rows.every((row) => {
    const current = byId.get(row.traceId);
    return (
      current &&
      fresh(row) &&
      typeof row.revision === "string" &&
      row.revision.length > 0 &&
      current.revision === row.revision &&
      JSON.stringify(report(current)) === JSON.stringify(report(row))
    );
  });
};

// Invalidate outstanding reads on replacement, clear or unmount. Other origins and
// windows without BroadcastChannel still check open reports periodically.
export const useDiagnosticCheck = (
  identity: unknown,
  rows: Diagnostic[],
  watch: boolean,
  expire: () => void,
  documentId?: string,
) => {
  const generation = useRef(0);
  const invalidate = () => {
    generation.current++;
    expire();
  };
  const check = async () => {
    const id = generation.current;
    const valid = await verify(rows, documentId).catch(() => false);
    if (id !== generation.current) return false;
    if (!valid) invalidate();
    return valid;
  };
  const latest = useRef({ check, invalidate, rows });
  latest.current = { check, invalidate, rows };
  useEffect(() => {
    const unsubscribe = watchDiagnosticClear(
      () => latest.current.rows,
      () => latest.current.invalidate(),
    );
    const revalidate = () => {
      if (watch) void latest.current.check();
    };
    if (watch) window.addEventListener("focus", revalidate);
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const poll = async () => {
      if ((await latest.current.check()) && active) timer = setTimeout(poll, 1000);
    };
    if (watch) timer = setTimeout(poll, 1000);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("focus", revalidate);
      unsubscribe();
    };
  }, [watch]);
  // Retire the previous selection before the new rows can receive a copy or export click.
  useLayoutEffect(
    () => () => {
      generation.current++;
    },
    [identity],
  );
  return { check, generation, invalidate };
};
