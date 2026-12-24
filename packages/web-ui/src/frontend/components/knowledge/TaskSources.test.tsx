import { setImmediate } from "node:timers/promises";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";
import { i18n } from "../../i18n/setup";
import { useWorkspace } from "../../state/workspace-store";
import { TaskSources } from "./TaskSources";

test("show the knowledge icon and remove a task source without deleting the document", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup, waitFor } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const language = i18n.language;
  const workspace = useWorkspace.getState();
  workspace.updateDraftSources("task", "add", ["one"]);
  try {
    await i18n.changeLanguage("en");
    const post = vi.fn();
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (init.body) {
        post(url, JSON.parse(String(init.body)));
        return Response.json([]);
      }
      return Response.json([{ id: "one", name: "Guide", ready: true }]);
    });
    const ui = render(
      <QueryClientProvider client={client}>
        <TaskSources session="task" disabled={false} />
      </QueryClientProvider>,
    );
    const name = await ui.findByText("Guide");
    expect(name.previousElementSibling?.matches("svg[aria-hidden=true]")).toBe(true);
    expect(ui.queryByText("Ready")).toBeNull();
    expect(ui.queryByText("Knowledge sources")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Remove Guide from task knowledge" }));
    await waitFor(() => expect(ui.queryByText("Guide")).toBeNull());
    expect(useWorkspace.getState().draftSources.task).toBeUndefined();
    expect(post).toHaveBeenCalledWith("/api/sessions/task/knowledge", {
      action: "remove",
      ids: ["one"],
    });
  } finally {
    cleanup();
    useWorkspace.setState(workspace, true);
    client.clear();
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("a failed source can resume indexing from the composer", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const language = i18n.language;
  const workspace = useWorkspace.getState();
  workspace.updateDraftSources("task", "add", ["one"]);
  try {
    await i18n.changeLanguage("en");
    const post = vi.fn();
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      if (init.body) post(JSON.parse(String(init.body)));
      return Response.json([
        {
          id: "one",
          name: "Guide",
          ready: false,
          embedding: { done: 16, total: 20, failed: !post.mock.calls.length },
        },
      ]);
    });
    const ui = render(
      <QueryClientProvider client={client}>
        <TaskSources session="task" disabled={false} />
      </QueryClientProvider>,
    );
    await ui.findByText("Embedding failed · Retry");
    fireEvent.click(ui.getByRole("button", { name: "Retry embedding for Guide" }));
    await ui.findByText("Embedding 16/20");
    expect(post).toHaveBeenCalledWith({ action: "retryIndex", id: "one" });
  } finally {
    cleanup();
    useWorkspace.setState(workspace, true);
    client.clear();
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
