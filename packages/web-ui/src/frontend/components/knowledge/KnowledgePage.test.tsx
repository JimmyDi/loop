import { setImmediate } from "node:timers/promises";
import { expect, test, vi } from "vitest";
import { Window } from "happy-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { i18n } from "../../i18n/setup";
import { useWorkspace } from "../../state/workspace-store";
import { KnowledgePage } from "./KnowledgePage";

test("add to current draft preserves its text and existing attachments, without sending", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup, waitFor } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const language = i18n.language;
  const workspace = useWorkspace.getState();
  try {
    await i18n.changeLanguage("en");
    workspace.open({ id: "chat", workspaceId: null });
    workspace.draft("chat", "Compare");
    workspace.attachFiles("chat", [{ name: "first.txt", text: "a" }]);
    workspace.showKnowledge(true);
    const post = vi.fn();
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      if (init.body) {
        post(JSON.parse(String(init.body)));
        return Response.json({ name: "guide.docx", text: "Body" });
      }
      return Response.json({
        documents: [{ id: "one", name: "guide.docx", size: 4, viewed: 1, created: 1 }],
        models: { installed: true, phase: "idle", components: [] },
        limits: { documentBytes: 1048576, nameCharacters: 32, documents: 10 },
      });
    });
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgePage />
      </QueryClientProvider>,
    );
    fireEvent.click(await ui.findByRole("button", { name: "Add to task" }));
    fireEvent.click(ui.getByRole("button", { name: "Current task" }));
    await waitFor(() => expect(useWorkspace.getState().knowledgeOpen).toBe(false));
    expect(useWorkspace.getState().files.chat).toEqual([
      { name: "first.txt", text: "a" },
      { name: "guide.docx.txt", text: "Body" },
    ]);
    expect(useWorkspace.getState().drafts.chat).toBe("Compare");
    expect(post.mock.calls).toEqual([[{ action: "open", id: "one" }]]);
  } finally {
    cleanup();
    client.clear();
    useWorkspace.setState(workspace, true);
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test.each([false, true])(
  "grant five selected sources without reading or attaching text, new task=%s",
  async (create) => {
    const window = new Window({ url: "http://localhost/" });
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", window.document);
    const { render, fireEvent, cleanup, waitFor } = await import("@testing-library/react/pure");
    const client = new QueryClient();
    const language = i18n.language;
    const workspace = useWorkspace.getState();
    try {
      await i18n.changeLanguage("en");
      workspace.open({ id: "chat", workspaceId: "project" });
      workspace.showKnowledge(true);
      const post = vi.fn();
      let installed = create;
      const ids = ["one", "two", "three", "four", "five"];
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        if (init.body) {
          if (JSON.parse(String(init.body)).action === "installModels") {
            installed = true;
            return Response.json({});
          }
          post(url, JSON.parse(String(init.body)));
          return Response.json(url === "/api/sessions" ? { sessionId: "new" } : []);
        }
        return Response.json({
          documents: ids.map((id) => ({ id, name: id, size: 10, created: 1, viewed: 1 })),
          models: { installed, phase: "idle", components: [] },
          limits: { documentBytes: 1048576, nameCharacters: 32, documents: 10 },
        });
      });
      const ui = render(
        <QueryClientProvider client={client}>
          <KnowledgePage />
        </QueryClientProvider>,
      );
      await ui.findByText("one");
      fireEvent.click(ui.getByRole("checkbox", { name: "Select all" }));
      fireEvent.click(ui.getAllByRole("button", { name: "Add to task" }).at(-1)!);
      fireEvent.click(ui.getByRole("radio", { name: "As knowledge source" }));
      if (!create) {
        const button = ui.getByRole("button", { name: "Current task" });
        expect(button.hasAttribute("disabled")).toBe(true);
        fireEvent.click(ui.getByRole("button", { name: "Download and install" }));
        await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
      }
      fireEvent.click(ui.getByRole("button", { name: create ? "New task" : "Current task" }));
      await waitFor(() => expect(useWorkspace.getState().knowledgeOpen).toBe(false));
      const target = create ? "new" : "chat";
      expect(useWorkspace.getState().active?.id).toBe(target);
      expect(useWorkspace.getState().files[target]).toBeUndefined();
      expect(post.mock.calls).toEqual([
        ...(create ? [["/api/sessions", { workspaceId: null }]] : []),
        ["/api/sessions/" + target + "/knowledge", { action: "add", ids }],
      ]);
    } finally {
      cleanup();
      client.clear();
      useWorkspace.setState(workspace, true);
      await i18n.changeLanguage(language);
      await setImmediate();
      vi.unstubAllGlobals();
      await window.happyDOM.close();
    }
  },
);
