import { setImmediate } from "node:timers/promises";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";
import { i18n } from "../../i18n/setup";
import { TaskSources } from "./TaskSources";

test("show retrieval mode and remove a task source without deleting the document", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup, waitFor } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const language = i18n.language;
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
    await ui.findByText("Ready");
    fireEvent.click(ui.getByRole("button", { name: "Remove Guide from task knowledge" }));
    await waitFor(() => expect(ui.queryByText("Guide")).toBeNull());
    expect(post).toHaveBeenCalledWith("/api/sessions/task/knowledge", {
      action: "remove",
      ids: ["one"],
    });
  } finally {
    cleanup();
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
          embedding: { done: 16, total: 20, failed: !init.body },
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
    expect(post).toHaveBeenCalledWith({ action: "add", ids: ["one"] });
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
