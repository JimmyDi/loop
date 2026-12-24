import { expect, test } from "vitest";
import { Window } from "happy-dom";

import type { SessionSnapshot } from "../../shared/protocol";

test("voice delivery returns explicit outcomes and honors an acknowledgment before a lost HTTP response", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  Object.assign(globalThis, { window, document: window.document });
  const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
  const { usePrompt } = await import("./usePrompt");
  const { useWorkspace } = await import("../state/workspace-store");
  const { useRequests } = await import("../state/request-store");
  const workspace = useWorkspace.getState();
  const requests = useRequests.getState();
  const snapshot = {
    sessionId: "voice-delivery",
    streamId: "stream",
    operation: "idle",
    tools: {},
    state: { messages: [], isRunning: false, hasPendingSave: false },
  } as unknown as SessionSnapshot;
  const response = Promise.withResolvers<Response>();
  globalThis.fetch = (() => response.promise) as typeof fetch;
  try {
    useWorkspace.setState({ drafts: { "voice-delivery": "Typed draft" } });
    useRequests.setState({ pending: {}, delivery: {} });
    const { result, rerender } = renderHook(({ value }) => usePrompt(value), {
      initialProps: { value: snapshot },
    });
    let submission: ReturnType<typeof result.current.submitText> | undefined;
    act(() => {
      submission = result.current.submitText("Accepted speech");
    });
    const requestId = useRequests.getState().pending[snapshot.sessionId]!.requestId;
    rerender({ value: { ...snapshot, requestId } });
    await act(async () => {
      response.reject(new Error("lost"));
      expect(await submission).toBe("accepted");
    });
    expect(result.current.text).toBe("Typed draft");
    globalThis.fetch = (async () =>
      Response.json({ code: "invalid_prompt" }, { status: 400 })) as typeof fetch;
    await act(async () => {
      expect(await result.current.submitText("Rejected speech")).toBe("rejected");
    });
    globalThis.fetch = (async () => {
      throw new Error("lost");
    }) as typeof fetch;
    await act(async () => {
      expect(await result.current.submitText("Unconfirmed speech")).toBe("uncertain");
    });
    await act(async () => {
      expect(await result.current.submitText("Blocked speech")).toBe("skipped");
    });
    expect(useRequests.getState().pending[snapshot.sessionId]?.text).toBe("Unconfirmed speech");
  } finally {
    cleanup();
    useWorkspace.setState(workspace, true);
    useRequests.setState(requests, true);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("large attachments are submitted intact and API failures preserve drafts for retry", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  Object.assign(globalThis, { window, document: window.document });
  const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
  const { usePrompt } = await import("./usePrompt");
  const { useWorkspace } = await import("../state/workspace-store");
  const { useRequests } = await import("../state/request-store");
  const workspace = useWorkspace.getState();
  const pending = useRequests.getState();
  const files = [{ name: "large.ts", text: "x".repeat(1024 * 1024) }];
  const images = [{ type: "image" as const, data: "AAAA", mimeType: "image/png" }];
  const snapshot: SessionSnapshot = {
    streamId: "stream",
    sessionId: "context",
    workspaceId: "project",
    tools: {},
    model: { id: "test", provider: "test", name: "Test" },
    operation: "idle",
    state: {
      messages: [],
      isRunning: false,
      outcome: "idle",
      listenerErrors: [],
      hasPendingSave: false,
    },
  };
  try {
    useWorkspace.setState({
      drafts: { context: "Review" },
      draftSources: { context: ["one"] },
      files: { context: files },
      images: { context: images },
      skills: { context: [{ id: "a".repeat(24), name: "Review" }] },
    });
    useRequests.setState({ pending: {} });
    const bodies: { requestId: string; files: typeof files; skills: string[] }[] = [];
    globalThis.fetch = (async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return bodies.length === 1
        ? Response.json({ code: "session_busy", message: "Session is busy" }, { status: 409 })
        : Response.json({ runId: "run" }, { status: 202 });
    }) as typeof fetch;
    const { result } = renderHook(() => usePrompt(snapshot));
    await act(() => result.current.submit());
    expect(bodies[0]).toHaveProperty("knowledgeSourceIds", ["one"]);
    expect(bodies[0]).not.toHaveProperty("draftSources");
    expect(useWorkspace.getState().draftSources.context).toEqual(["one"]);
    expect(bodies[0]?.files).toEqual(files);
    expect(bodies[0]?.skills).toEqual(["a".repeat(24)]);
    expect(useWorkspace.getState().skills.context).toEqual([
      { id: "a".repeat(24), name: "Review" },
    ]);
    expect(result.current.error).toMatchObject({ code: "session_busy" });
    expect(result.current.text).toBe("Review");
    expect(result.current.files).toEqual(files);
    expect(result.current.images).toEqual(images);
    expect(result.current.uncertain).toBe(false);
    expect(result.current.pending).toBe(false);
    expect(useRequests.getState().pending.context).toBeUndefined();
    await act(() => result.current.submit());
    expect(result.current.error).toBeUndefined();
    expect(useWorkspace.getState().draftSources.context).toBeUndefined();
    expect(bodies[1]?.files).toEqual(files);
    expect(bodies[1]?.requestId).not.toBe(bodies[0]?.requestId);
    expect(result.current.uncertain).toBe(false);
    expect(result.current.pending).toBe(false);
  } finally {
    cleanup();
    useWorkspace.setState(workspace, true);
    useRequests.setState(pending, true);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test.each(["network", "503", "504"])(
  "lost prompt response (%s) preserves draft and retries the same identity",
  async (failure) => {
    const window = new Window();
    const previous = {
      window: globalThis.window,
      document: globalThis.document,
      fetch: globalThis.fetch,
    };

    Object.assign(globalThis, { window, document: window.document });

    try {
      const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
      const { usePrompt } = await import("./usePrompt");
      const { useWorkspace } = await import("../state/workspace-store");
      const { useRequests } = await import("../state/request-store");
      const snapshot: SessionSnapshot = {
        streamId: "stream",
        sessionId: "s",
        workspaceId: "p",
        tools: {},
        model: { id: "test", provider: "test", name: "Test" },
        operation: "idle",
        state: {
          messages: [],
          isRunning: false,
          outcome: "idle",
          listenerErrors: [],
          hasPendingSave: false,
        },
      };
      const requests: string[] = [];

      useRequests.setState({ pending: {} });
      useWorkspace.getState().draft("s", "hello");
      const skill = { id: "b".repeat(24), name: "Review" };
      useWorkspace.getState().selectSkill("s", skill);
      const images = [{ type: "image" as const, mimeType: "image/png", data: "AAAA" }];
      useWorkspace.getState().attach("s", images);
      const files = [{ name: "example.ts", text: "const x = 1;" }];
      useWorkspace.getState().attachFiles("s", files);
      globalThis.fetch = (async (_url, init) => {
        if (!init?.method) return Response.json(snapshot);

        requests.push(String(init.body));

        if (requests.length === 1) {
          if (failure === "network") throw new Error("Network disconnected");
          return new Response(null, { status: Number(failure) });
        }

        return Response.json({ runId: "run" }, { status: 202 });
      }) as typeof fetch;

      const { result, rerender } = renderHook(({ value }) => usePrompt(value), {
        initialProps: { value: snapshot },
      });

      await act(() => result.current.submit());
      expect(result.current.uncertain).toBe(true);
      expect(result.current.pending).toBe(false);
      expect(result.current.text).toBe("hello");
      expect(result.current.images).toEqual(images);
      expect(result.current.files).toEqual(files);
      expect(useWorkspace.getState().skills.s).toEqual([skill]);
      act(() => useWorkspace.getState().attachFiles("s", []));
      expect(result.current.files).toEqual([]);
      await act(() => result.current.submit(true));
      expect(requests[0]).toBe(requests[1]);
      expect(result.current.uncertain).toBe(false);
      expect(result.current.pending).toBe(false);
      const request = JSON.parse(requests[0]!);
      expect(request.images).toEqual(images);
      expect(request.files).toEqual(files);
      expect(request.skills).toEqual([skill.id]);

      rerender({
        value: {
          ...snapshot,
          requestId: request.requestId,
          state: { ...snapshot.state, outcome: "success" },
        },
      });
      expect(result.current.text).toBe("");
      expect(result.current.images).toEqual([]);
      expect(result.current.files).toEqual([]);
      expect(result.current.pending).toBe(false);
      cleanup();
    } finally {
      Object.assign(globalThis, previous);
      await window.happyDOM.close();
    }
  },
);

test.each(["accepted", "lost"])(
  "SSE completion before a %s HTTP response does not restore the request or warning",
  async (responseKind) => {
    const window = new Window();
    const previous = {
      window: globalThis.window,
      document: globalThis.document,
      fetch: globalThis.fetch,
    };
    Object.assign(globalThis, { window, document: window.document });
    const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
    const { usePrompt } = await import("./usePrompt");
    const { useWorkspace } = await import("../state/workspace-store");
    const { useRequests } = await import("../state/request-store");
    const workspace = useWorkspace.getState();
    const requests = useRequests.getState();
    const response = Promise.withResolvers<Response>();
    const snapshot: SessionSnapshot = {
      streamId: "stream",
      sessionId: "early-completion",
      workspaceId: "project",
      tools: {},
      model: { id: "test", provider: "test", name: "Test" },
      operation: "idle",
      state: {
        messages: [],
        isRunning: false,
        outcome: "idle",
        listenerErrors: [],
        hasPendingSave: false,
      },
    };
    globalThis.fetch = (() => response.promise) as typeof fetch;
    try {
      useWorkspace.setState({ drafts: { "early-completion": "Hello" }, images: {}, files: {} });
      useRequests.setState({ pending: {}, delivery: {} });
      const { result, rerender } = renderHook(({ value }) => usePrompt(value), {
        initialProps: { value: snapshot },
      });
      let submission: Promise<void> | undefined;
      act(() => {
        submission = result.current.submit();
      });
      const requestId = useRequests.getState().pending[snapshot.sessionId]!.requestId;
      rerender({
        value: {
          ...snapshot,
          requestId,
          state: { ...snapshot.state, outcome: "success" },
        },
      });
      expect(result.current.text).toBe("");
      expect(result.current.pending).toBe(false);
      await act(async () => {
        if (responseKind === "lost") response.reject(new Error("Network disconnected"));
        else response.resolve(Response.json({ runId: "run" }, { status: 202 }));
        await submission;
      });
      expect(result.current.uncertain).toBe(false);
      expect(result.current.error).toBeUndefined();
      expect(useRequests.getState().pending[snapshot.sessionId]).toBeUndefined();
      expect(useRequests.getState().delivery[snapshot.sessionId]).toBeUndefined();
    } finally {
      cleanup();
      useWorkspace.setState(workspace, true);
      useRequests.setState(requests, true);
      Object.assign(globalThis, previous);
      await window.happyDOM.close();
    }
  },
);

test.each(["restored", "restarted"])(
  "%s requests remain recoverable without a new request identity",
  async (source) => {
    const window = new Window();
    const previous = {
      window: globalThis.window,
      document: globalThis.document,
      fetch: globalThis.fetch,
    };
    Object.assign(globalThis, { window, document: window.document });
    const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
    const { usePrompt } = await import("./usePrompt");
    const { useWorkspace } = await import("../state/workspace-store");
    const { useRequests } = await import("../state/request-store");
    const workspace = useWorkspace.getState();
    const requests = useRequests.getState();
    const request = { requestId: "saved-request", streamId: "stream", text: "Hello" };
    const snapshot: SessionSnapshot = {
      streamId: source === "restored" ? "stream" : "new-stream",
      sessionId: "recovery",
      workspaceId: "project",
      tools: {},
      model: { id: "test", provider: "test", name: "Test" },
      operation: "idle",
      state: {
        messages: [],
        isRunning: false,
        outcome: "idle",
        listenerErrors: [],
        hasPendingSave: false,
      },
    };
    let fetched = 0;
    globalThis.fetch = (async (_url, init) => {
      fetched++;
      expect(init?.method).toBeUndefined();
      return Response.json(
        source === "restored" ? { ...snapshot, requestId: request.requestId } : snapshot,
      );
    }) as typeof fetch;
    try {
      useWorkspace.setState({ drafts: { recovery: request.text }, images: {}, files: {} });
      useRequests
        .getState()
        .put("recovery", request, source === "restarted" ? "accepted" : undefined);
      const { result } = renderHook(() => usePrompt(snapshot));
      expect(result.current.uncertain).toBe(true);
      expect(result.current.pending).toBe(false);
      await act(() => result.current.submit());
      expect(fetched).toBe(0);
      await act(() => result.current.submit(true));
      expect(fetched).toBe(1);
      expect(result.current.uncertain).toBe(false);
      expect(result.current.text).toBe(source === "restored" ? "" : request.text);
      if (source === "restored") {
        expect(result.current.pending).toBe(false);
        expect(result.current.error).toBeUndefined();
        expect(useRequests.getState().pending.recovery).toBeUndefined();
      } else {
        expect(result.current.pending).toBe(false);
        expect(result.current.error).toMatchObject({ code: "delivery_unknown" });
        expect(useRequests.getState().pending.recovery).toBeUndefined();
      }
    } finally {
      cleanup();
      useWorkspace.setState(workspace, true);
      useRequests.setState(requests, true);
      Object.assign(globalThis, previous);
      await window.happyDOM.close();
    }
  },
);

test.each(["success", "error", "cancelled"] as const)(
  "file-only prompts support completion and failure recovery: %s",
  async (outcome) => {
    const window = new Window();
    const previous = {
      window: globalThis.window,
      document: globalThis.document,
      fetch: globalThis.fetch,
    };
    Object.assign(globalThis, { window, document: window.document });
    const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
    const { usePrompt } = await import("./usePrompt");
    const { useWorkspace } = await import("../state/workspace-store");
    const { useRequests } = await import("../state/request-store");
    const { promptContent } = await import("../../shared/prompt-images");
    const workspace = useWorkspace.getState();
    const pending = useRequests.getState();
    const files = [{ name: "example.txt", text: "Example" }];
    const snapshot: SessionSnapshot = {
      streamId: "stream",
      sessionId: "file-only",
      workspaceId: "project",
      tools: {},
      model: { id: "test", provider: "test", name: "Test" },
      operation: "idle",
      state: {
        messages: [],
        isRunning: false,
        outcome: "idle",
        listenerErrors: [],
        hasPendingSave: false,
      },
    };
    try {
      useWorkspace.setState({ images: {}, files: { "file-only": files }, drafts: {} });
      useRequests.setState({ pending: {} });
      let body: { requestId: string; text: string; files: typeof files } | undefined;
      globalThis.fetch = (async (_url, init) => {
        body = JSON.parse(String(init?.body));
        return Response.json({}, { status: 202 });
      }) as typeof fetch;
      const { result, rerender } = renderHook(({ value }) => usePrompt(value), {
        initialProps: { value: snapshot },
      });
      await act(() => result.current.submit());
      expect(body?.text).toBe("");
      expect(body?.files).toEqual(files);
      const accepted = {
        ...snapshot,
        requestId: body!.requestId,
        operation: "prompt" as const,
        state: {
          ...snapshot.state,
          messages: [
            { role: "user" as const, content: promptContent("", [], files), timestamp: 0 },
          ],
        },
      };
      rerender({ value: accepted });
      expect(result.current.files).toEqual([]);
      act(() => useWorkspace.getState().attachFiles("file-only", []));
      rerender({
        value: { ...accepted, operation: "idle", state: { ...accepted.state, outcome } },
      });
      expect(result.current.files).toEqual([]);
      expect(useRequests.getState().pending["file-only"]).toBeUndefined();
    } finally {
      cleanup();
      useWorkspace.setState(workspace, true);
      useRequests.setState(pending, true);
      Object.assign(globalThis, previous);
      await window.happyDOM.close();
    }
  },
);

test("busy submissions queue independently and late confirmations preserve the next draft", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  Object.assign(globalThis, { window, document: window.document });
  const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
  const { usePrompt } = await import("./usePrompt");
  const { useWorkspace } = await import("../state/workspace-store");
  const { useRequests } = await import("../state/request-store");
  const workspace = useWorkspace.getState();
  const requests = useRequests.getState();
  const snapshot: SessionSnapshot = {
    streamId: "stream",
    sessionId: "queue-test",
    workspaceId: "project",
    model: { id: "test", provider: "test", name: "Test" },
    operation: "prompt",
    tools: {},
    state: {
      messages: [],
      isRunning: true,
      hasPendingSave: false,
      outcome: "idle",
      listenerErrors: [],
    },
  };
  const response = Promise.withResolvers<Response>();
  const bodies: { requestId: string; text: string }[] = [];
  globalThis.fetch = (async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    return bodies.length === 1
      ? response.promise
      : Response.json({ runId: "queued" }, { status: 202 });
  }) as typeof fetch;
  try {
    useWorkspace.setState({ drafts: { "queue-test": "first" }, images: {}, files: {}, skills: {} });
    useRequests.setState({ pending: {}, delivery: {} });
    const { result } = renderHook(() => usePrompt(snapshot));
    let submission: Promise<void>;
    act(() => {
      submission = result.current.submit();
    });
    act(() => result.current.setText("new draft"));
    await act(async () => {
      response.resolve(Response.json({ runId: "queued" }, { status: 202 }));
      await submission;
    });
    expect(result.current.text).toBe("new draft");
    expect(result.current.pending).toBe(false);
    await act(() => result.current.submit());
    expect(bodies.map((body) => body.text)).toEqual(["first", "new draft"]);
    expect(bodies[0]?.requestId).not.toBe(bodies[1]?.requestId);
    expect(result.current.text).toBe("");
  } finally {
    cleanup();
    useWorkspace.setState(workspace, true);
    useRequests.setState(requests, true);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
