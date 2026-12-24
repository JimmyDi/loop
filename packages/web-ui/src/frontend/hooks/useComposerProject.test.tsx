import { expect, test, vi } from "vitest";
import { Window } from "happy-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import type { SessionSnapshot } from "../../shared/protocol";
import { taskSources } from "../lib/task-sources";
import { useWorkspace } from "../state/workspace-store";

test.each([
  [false, false],
  [false, true],
  [true, false],
])(
  "switching draft project preserves input and configuration; failure=%s, sources=%s",
  async (failure, withSources) => {
    const window = new Window();
    const previous = {
      window: globalThis.window,
      document: globalThis.document,
      fetch: globalThis.fetch,
    };
    const state = useWorkspace.getState();
    Object.assign(globalThis, { window, document: window.document });
    const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
    const { useComposerProject } = await import("./useComposerProject");
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(
      taskSources("old").queryKey,
      withSources ? [{ id: "one", name: "Guide" }] : [],
    );
    const a = { id: "a", name: "First", cwd: "/first" };
    const b = { id: "b", name: "Second", cwd: "/second" };
    client.setQueryData(["projects"], [a, b]);
    const snapshot: SessionSnapshot = {
      sessionId: "old",
      workspaceId: "a",
      streamId: "stream",
      operation: "idle",
      tools: {},
      model: { provider: "example", id: "selected", name: "Selected" },
      effort: "high",
      state: {
        messages: [],
        isRunning: false,
        hasPendingSave: false,
        outcome: "idle",
        listenerErrors: [],
        permissionPreset: "workspace-write",
      },
    };
    let next: SessionSnapshot = {
      ...snapshot,
      sessionId: "new",
      workspaceId: "b",
      model: { provider: "example", id: "default", name: "Default" },
      effort: "low",
      state: { ...snapshot.state, permissionPreset: "read-only" },
    };
    const writes: { url: string; body: unknown }[] = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      const body = JSON.parse(String(init?.body));
      writes.push({ url: String(url), body });
      if (failure) return Response.json({ code: "project_busy" }, { status: 409 });
      if (String(url).endsWith("/model"))
        next = { ...next, model: snapshot.model, effort: snapshot.effort };
      if (String(url).endsWith("/permission"))
        next = {
          ...next,
          state: { ...next.state, permissionPreset: snapshot.state.permissionPreset },
        };
      if (String(url).endsWith("/knowledge")) return Response.json([{ id: "one", name: "Guide" }]);
      return Response.json(next);
    }) as typeof fetch;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    try {
      useWorkspace.setState({
        active: { id: "old", workspaceId: "a" },
        drafts: { old: "Keep text" },
        images: { old: [{ type: "image", data: "aA==", mimeType: "image/png" }] },
        files: { old: [{ name: "example.txt", text: "Keep file" }] },
      });
      const { result } = renderHook(() => useComposerProject(snapshot, true), { wrapper });
      expect(result.current.hasProject).toBe(true);
      expect(useWorkspace.getState().drafts.old).toBe("Keep text");
      let selected = false;
      await act(async () => {
        selected = await result.current.select(b);
      });
      expect(selected).toBe(!failure);
      if (failure) {
        expect(result.current.error).toBeTruthy();
        expect(result.current.hasProject).toBe(true);
        expect(useWorkspace.getState().active?.id).toBe("old");
        expect(useWorkspace.getState().drafts.old).toBe("Keep text");
      } else {
        expect(writes.map((item) => item.url)).toEqual([
          "/api/sessions",
          "/api/sessions/new/model",
          "/api/sessions/new/permission",
          ...(withSources ? ["/api/sessions/new/knowledge"] : []),
        ]);
        if (withSources) {
          expect(writes[3]?.body).toEqual({ action: "move", from: "old" });
          expect(client.getQueryData(taskSources("old").queryKey)).toEqual([]);
          expect(client.getQueryData(taskSources("new").queryKey)).toEqual([
            { id: "one", name: "Guide" },
          ]);
        }
        expect(writes[0]?.body).toEqual({ workspaceId: "b" });
        expect(useWorkspace.getState().active).toEqual({ id: "new", workspaceId: "b" });
        expect(useWorkspace.getState().drafts.new).toBe("Keep text");
        expect(useWorkspace.getState().files.new?.[0]?.text).toBe("Keep file");
        expect(useWorkspace.getState().images.new).toHaveLength(1);
        expect(client.getQueryData(["session", "new"])).toEqual(next);
        expect(next.state.permissionPreset).toBe("workspace-write");
        expect(next.effort).toBe("high");
      }
    } finally {
      cleanup();
      client.clear();
      useWorkspace.setState(state, true);
      Object.assign(globalThis, previous);
      await window.happyDOM.close();
    }
  },
);
