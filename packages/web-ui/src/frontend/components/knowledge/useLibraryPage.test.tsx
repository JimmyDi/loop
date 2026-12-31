import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import type { ReactNode } from "react";
import { expect, test, vi } from "vitest";

import { useLibraryPage } from "./useLibraryPage";

test("cancels pending progress requests when the user turns the page", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  let progress: AbortSignal | null | undefined;
  let polls = 0;
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (init.body) {
        polls++;
        progress = init.signal;
        return new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        });
      }
      const last = url.includes("cursor=");
      const pending = { done: 1, total: 3, failed: false };
      return Response.json({
        documents: [
          last ? { id: "b", ready: true } : { id: "a", ready: false, embedding: pending },
        ],
        nextCursor: last ? undefined : "2:1",
        total: 2,
        pageSize: 1,
      });
    });
    const { result } = renderHook(() => useLibraryPage(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    const tick = async (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    await tick(10);
    await tick(1510);
    expect(progress?.aborted).toBe(false);
    act(() => {
      result.current.next();
    });
    expect(progress?.aborted).toBe(true);
    await tick(5000);
    expect(result.current.rows).toEqual([{ id: "b", ready: true }]);
    expect(polls).toBe(1);
  } finally {
    cleanup();
    client.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("polls only pending page IDs, merges progress and stops after completion or failure", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const pending = { done: 1, total: 3, failed: false };
  const documents = [
    { id: "a", name: "A", ready: false, embedding: pending },
    { id: "b", name: "B", ready: false, embedding: pending },
    { id: "c", name: "C", ready: true },
    { id: "d", name: "D", ready: false, embedding: { ...pending, failed: true } },
  ];
  const calls: unknown[] = [];
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push(init.body ? JSON.parse(String(init.body)) : url);
      if (!init.body) return Response.json({ documents, total: 4, pageSize: 50 });
      return Response.json(
        calls.length === 2
          ? [
              { id: "a", ready: true },
              { id: "b", ready: false, embedding: { ...pending, done: 2 } },
            ]
          : [{ id: "b", ready: false, embedding: { ...pending, done: 2, failed: true } }],
      );
    });
    const { result } = renderHook(() => useLibraryPage(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    const tick = async (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    await tick(10);
    expect(result.current.rows.map((row) => row.id)).toEqual(["a", "b", "c"]);
    expect(result.current.total).toBe(3);
    act(() => result.current.setChecked(["a", "b", "d"]));
    const stable = result.current.rows[2];
    await tick(1510);
    expect(result.current.rows[0]).toMatchObject({ id: "a", name: "A", ready: true });
    expect(result.current.rows[0]?.embedding).toBeUndefined();
    expect(result.current.rows[1]?.embedding?.done).toBe(2);
    expect(result.current.rows[2]).toBe(stable);
    expect(result.current.selected).toEqual(["a", "b"]);
    await tick(1510);
    expect(result.current.rows.map((row) => row.id)).toEqual(["a", "c"]);
    expect(result.current.total).toBe(2);
    expect(result.current.selected).toEqual(["a"]);
    await tick(5000);
    expect(calls).toEqual([
      "/api/knowledge",
      { action: "indexStatus", ids: ["a", "b"] },
      { action: "indexStatus", ids: ["b"] },
    ]);
  } finally {
    cleanup();
    client.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("refills a page when a pending index fails and removes it from selection", async () => {
  const win = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const embedding = { done: 0, total: 2, failed: false };
  let failed = false;
  try {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      if (init.body) {
        failed = true;
        return Response.json([
          { id: "a", ready: false, embedding: { ...embedding, failed: true } },
        ]);
      }
      return Response.json(
        failed
          ? { documents: [{ id: "b", ready: true }], total: 1, pageSize: 1 }
          : {
              documents: [{ id: "a", ready: false, embedding }],
              total: 2,
              pageSize: 1,
              nextCursor: "2:1",
            },
      );
    });
    const { result } = renderHook(() => useLibraryPage(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    act(() => result.current.setChecked(["a"]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1510);
    });
    expect(result.current.rows.map((row) => row.id)).toEqual(["b"]);
    expect(result.current.selected).toEqual([]);
    expect(result.current.total).toBe(1);
    expect(result.current.hasNext).toBe(false);
  } finally {
    cleanup();
    client.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    await win.happyDOM.close();
  }
});
