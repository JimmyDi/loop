import { setImmediate } from "node:timers/promises";
import { expect, test, vi } from "vitest";
import { Window } from "happy-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ModelStatus } from "../../../shared/knowledge";
import { i18n } from "../../i18n/setup";
import { useWorkspace } from "../../state/workspace-store";
import { useSettings } from "../../state/settings-store";
import { SettingsPanel } from "../settings/SettingsPanel";
import { KnowledgePage } from "./KnowledgePage";

test("blocks imports until models are ready and refreshes if they disappear during upload", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup, waitFor, act } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const language = i18n.language;
  const post = vi.fn();
  let models: ModelStatus | undefined;
  const ready: ModelStatus = { installed: true, phase: "idle", components: [] };
  try {
    await i18n.changeLanguage("en");
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      if (_.endsWith("batch=start")) return Response.json({ batch: "test" });
      if (init.method === "PUT") return Response.json({});
      if (init.body) {
        post(_, init.body);
        if (_.includes("blank.pdf"))
          return Response.json({ code: "knowledge_no_text" }, { status: 422 });
        if (_.includes("good.txt")) return Response.json({ id: "good" });
        if (_.includes("scan.pdf"))
          return Response.json({ code: "knowledge_ocr_required" }, { status: 422 });
        models = { ...ready, installed: false };
        return Response.json({ code: "knowledge_models_required" }, { status: 409 });
      }

      return Response.json({
        documents: [],
        models,
        limits: {
          uploadBytes: 1024 ** 3,
          documentBytes: 1048576,
          nameCharacters: 32,
          documents: 10,
        },
      });
    });
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgePage />
      </QueryClientProvider>,
    );
    const create = ui.getByRole("button", { name: "New" });
    const upload = ui.getByRole("button", { name: "Upload" });
    const checkImportHint = (hint: string | null) => {
      for (const button of [create, upload]) {
        const wrapper = button.closest(".knowledge-import");
        expect(wrapper?.getAttribute("title")).toBe(hint);
        if (hint) expect(button.title).toBe(hint);
      }
    };
    const input = ui.container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["Example"], "sample.txt");
    const choose = () => fireEvent.change(input, { target: { files: [file] } });
    const checkDisabled = () => {
      for (const control of [create, upload, input])
        expect(control.hasAttribute("disabled")).toBe(true);
    };
    const refresh = async (status: ModelStatus) => {
      models = status;
      await act(async () => {
        await client.invalidateQueries({ queryKey: ["library"] });
        await setImmediate();
      });
    };
    checkDisabled();
    await ui.findByText(i18n.t("library.modelsRequired"));
    checkDisabled();
    checkImportHint(null);
    for (const button of [create, upload]) expect(button.hasAttribute("title")).toBe(false);
    fireEvent.click(create);
    expect(ui.queryByRole("dialog")).toBeNull();
    choose();
    for (const phase of ["installing", "paused", "error"] as const) {
      await refresh({ ...ready, phase });
      await ui.findByRole("button", { name: "Manage search models in Settings" });
      checkDisabled();
      checkImportHint("Manage search models in Settings");
    }
    expect(post).not.toHaveBeenCalled();
    await refresh(ready);
    await ui.findByText("Create or upload your first document");
    expect(input.disabled).toBe(false);
    choose();
    await waitFor(() =>
      expect(ui.getByText("sample.txt").closest("li")?.textContent).toContain(
        i18n.t("library.modelsRequired"),
      ),
    );
    fireEvent.click(ui.getByRole("button", { name: "Confirm" }));
    expect(post).toHaveBeenCalledWith("/api/knowledge/upload?batch=test&name=sample.txt", file);
    expect(input.accept).toContain(".pdf,.xlsx,.pptx");
    expect(ui.getByRole("button", { name: "Set up" })).toBeTruthy();
    checkDisabled();
    checkImportHint("Click “Set up” in the top right to configure search models.");
    expect(ui.getByRole("button", { name: "Add" }).title).toBe(create.title);
    expect(ui.getByRole("button", { name: "Delete" }).title).toBe("Delete document");
    await act(async () => {
      await i18n.changeLanguage("zh");
    });
    checkImportHint("点击右上角的「前往设置启用语义检索」完成配置。");
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    await refresh(ready);
    await ui.findByText("Create or upload your first document");
    checkImportHint(null);
    expect(create.hasAttribute("title")).toBe(false);
    expect(upload.title).toBe(i18n.t("library.format", { maxMiB: 1, maxGiB: 1 }));
    expect(ui.queryByRole("alert")).toBeNull();
    fireEvent.change(input, {
      target: { files: [new File(["ok"], "good.txt"), new File(["blank"], "blank.pdf")] },
    });
    const failure = await ui.findByText("No readable text found.");
    expect(ui.getByText("1 imported")).toBeTruthy();
    expect(ui.getByText("1 failed")).toBeTruthy();
    expect(failure.previousElementSibling?.textContent).toBe("blank.pdf");
    expect(ui.queryByRole("tooltip")).toBeNull();
    expect(ui.getByText("good.txt").closest("li")?.dataset.state).toBe("success");
    fireEvent.click(ui.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(input.disabled).toBe(false));
    fireEvent.change(input, { target: { files: [new File(["scan"], "scan.pdf")] } });
    fireEvent.click(await ui.findByRole("button", { name: "Set up OCR" }));
    expect(useSettings.getState().section).toBe("knowledge");
    useSettings.getState().close();
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("name searches cancel superseded requests and clear the previous selection", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup, waitFor } = await import("@testing-library/react/pure");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const language = i18n.language;
  const workspace = useWorkspace.getState();
  const active = { id: "chat", workspaceId: null };
  try {
    await i18n.changeLanguage("en");
    workspace.open(active);
    workspace.showKnowledge(true);
    const urls: string[] = [];
    let pending: AbortSignal | null | undefined;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      urls.push(url);
      const query = new URL(url, window.location.href).searchParams.get("q");
      if (query === "旧") {
        pending = init.signal;
        return new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        });
      }
      const name = query ?? "Start";
      return Response.json({
        documents: [{ id: name, name, size: 1, created: 1 }],
        limits: {
          uploadBytes: 1024 ** 3,
          documentBytes: 1048576,
          nameCharacters: 32,
          documents: 10,
        },
      });
    });
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgePage />
      </QueryClientProvider>,
    );
    fireEvent.click(await ui.findByRole("checkbox", { name: "Start" }));
    expect(urls).toEqual(["/api/knowledge"]);
    const input = ui.getByRole("searchbox");
    fireEvent.change(input, { target: { value: "旧" } });
    await waitFor(() => expect(pending?.aborted).toBe(false));
    expect(ui.queryByText("Start")).toBeNull();
    fireEvent.change(input, { target: { value: "  中文 & C++  " } });
    await ui.findByText("中文 & C++");
    expect(pending?.aborted).toBe(true);
    fireEvent.change(input, { target: { value: "" } });
    const original = await ui.findByRole("checkbox", { name: "Start" });
    expect((original as HTMLInputElement).checked).toBe(false);
    fireEvent.click(ui.getByRole("button", { name: "Back to chat" }));
    expect(useWorkspace.getState()).toMatchObject({ knowledgeOpen: false, active });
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

test.each(["row", "preview"])(
  "%s opens a new task without modifying the current draft",
  async (entry) => {
    const window = new Window({ url: "http://localhost/" });
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", window.document);
    const { render, fireEvent, cleanup, waitFor, within } = await import(
      "@testing-library/react/pure"
    );
    const client = new QueryClient();
    const language = i18n.language;
    const workspace = useWorkspace.getState();
    try {
      await i18n.changeLanguage("en");
      workspace.open({ id: "chat", workspaceId: "unavailable" });
      client.setQueryData(["projects"], [{ id: "unavailable", accessible: false }]);
      let indexed = false;
      workspace.draft("chat", "Compare");
      workspace.attachFiles("chat", [{ name: "first.txt", text: "a" }]);
      workspace.showKnowledge(true);
      const post = vi.fn();
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        if (init.body) {
          post(url, JSON.parse(String(init.body)));
          if (url === "/api/sessions") return Response.json({ sessionId: "fresh" });
          if (url === "/api/sessions/fresh/knowledge")
            return Response.json([{ id: "one", name: "guide.docx" }]);
          return Response.json({ name: "guide.docx", text: "Body" });
        }
        return Response.json({
          documents: [{ id: "one", name: "guide.docx", ready: indexed, size: 4, created: 1 }],
          models: { installed: true, phase: "idle", components: [] },
          limits: {
            uploadBytes: 1024 ** 3,
            documentBytes: 1048576,
            nameCharacters: 32,
            documents: 10,
          },
        });
      });
      const ui = render(
        <QueryClientProvider client={client}>
          <KnowledgePage />
        </QueryClientProvider>,
      );
      if (entry === "preview") {
        fireEvent.click(await ui.findByRole("button", { name: "guide.docx" }));
        await ui.findByText("Body");
      }
      const container = entry === "preview" ? ui.getByRole("dialog") : ui.container;
      const add = await within(container).findByRole("button", { name: "Add to new task" });
      expect(add.hasAttribute("disabled")).toBe(true);
      indexed = true;
      await client.invalidateQueries({ queryKey: ["library"] });
      await waitFor(() => expect(add.hasAttribute("disabled")).toBe(false));
      fireEvent.click(add);
      await waitFor(() => expect(useWorkspace.getState().knowledgeOpen).toBe(false));
      const state = useWorkspace.getState();
      expect(state.active).toEqual({ id: "fresh", workspaceId: null });
      expect(state.files.chat).toEqual([{ name: "first.txt", text: "a" }]);
      expect(state.drafts.chat).toBe("Compare");
      expect(state.draftSources.fresh).toEqual(["one"]);
      expect(state.files.fresh).toBeUndefined();
      expect(post.mock.calls).toEqual([
        ...(entry === "preview" ? [["/api/knowledge", { action: "open", id: "one" }]] : []),
        ["/api/sessions", { workspaceId: null }],
        ["/api/sessions/fresh/knowledge", { action: "add", ids: ["one"] }],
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

test.each([false, true])(
  "open five sources in a new task in the active project, initially ready=%s",
  async (ready) => {
    const window = new Window({ url: "http://localhost/" });
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", window.document);
    const { render, fireEvent, cleanup, waitFor, within } = await import(
      "@testing-library/react/pure"
    );
    const client = new QueryClient();
    const language = i18n.language;
    const workspace = useWorkspace.getState();
    try {
      await i18n.changeLanguage("en");
      workspace.open({ id: "chat", workspaceId: "project" });
      workspace.showKnowledge(true);
      const post = vi.fn();
      client.setQueryData(["projects"], [{ id: "project" }]);
      let installed = ready;
      let pending = ready;
      const ids = ["one", "two", "three", "four", "five"];
      const models = () => ({ installed, phase: "idle", components: [] });
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        if (url === "/api/knowledge/models") return Response.json(models());
        if (init.body) {
          if (JSON.parse(String(init.body)).action === "installModels") {
            installed = true;
            return Response.json(models());
          }
          post(url, JSON.parse(String(init.body)));
          return Response.json(url === "/api/sessions" ? { sessionId: "new" } : []);
        }
        return Response.json({
          documents: ids.map((id) => ({
            id,
            name: id,
            ready: installed && !(pending && id === "five"),
            size: 10,
            created: 1,
          })),
          models: models(),
          limits: {
            uploadBytes: 1024 ** 3,
            documentBytes: 1048576,
            nameCharacters: 32,
            documents: 10,
          },
        });
      });
      const Settings = () => {
        const { section, close } = useSettings();
        return section && <SettingsPanel initialSection={section} onClose={close} />;
      };
      const ui = render(
        <QueryClientProvider client={client}>
          <KnowledgePage />
          <Settings />
        </QueryClientProvider>,
      );
      await ui.findByText("one");
      const setup = () => ui.queryByRole("button", { name: "Set up" });
      expect(!!setup()).toBe(!ready);
      const header = ui.getByRole("heading", { name: "Knowledge" }).closest("header");
      if (!ready) expect(header?.contains(setup())).toBe(true);
      expect(ui.queryByRole("button", { name: "Download and install" })).toBeNull();
      const toolbar = ui.getByRole("group", { name: "Knowledge" });
      const tools = within(toolbar);
      const imports = [
        tools.getByRole("button", { name: "New" }),
        tools.getByRole("button", { name: "Upload" }),
        toolbar.querySelector('input[type="file"]')!,
      ];
      for (const control of imports) expect(control.hasAttribute("disabled")).toBe(!installed);
      expect(tools.getByRole("searchbox", { name: "Search by name" })).toBeTruthy();
      expect(toolbar.firstElementChild).toBe(tools.getByText("0 selected"));
      expect(tools.getAllByRole("button").map((button) => button.textContent)).toEqual([
        "New",
        "Upload",
        "Add",
        "Delete",
      ]);
      const add = tools.getByRole("button", { name: "Add" });
      const remove = tools.getByRole("button", { name: "Delete" });
      expect(add.hasAttribute("disabled")).toBe(true);
      expect(remove.hasAttribute("disabled")).toBe(true);
      const all = ui.getByRole("checkbox", { name: "Select all on this page" });
      fireEvent.click(all);
      expect(toolbar.firstElementChild).toBe(tools.getByText("5 selected"));
      expect(add.hasAttribute("disabled")).toBe(true);
      if (pending) {
        expect(remove.hasAttribute("disabled")).toBe(false);
        pending = false;
        await client.invalidateQueries({ queryKey: ["library"] });
        await waitFor(() => expect(add.hasAttribute("disabled")).toBe(false));
      }
      expect(remove.hasAttribute("disabled")).toBe(false);
      fireEvent.click(all);
      expect(tools.getByText("0 selected")).toBeTruthy();
      expect(add.hasAttribute("disabled")).toBe(true);
      expect(remove.hasAttribute("disabled")).toBe(true);
      fireEvent.click(all);
      if (!ready) {
        expect(
          ui
            .getAllByRole("button", { name: "Add to new task" })
            .every((button) => button.hasAttribute("disabled")),
        ).toBe(true);
        expect(post).not.toHaveBeenCalled();
        fireEvent.click(setup()!);
        const settings = within(await ui.findByRole("dialog", { name: "Settings" }));
        expect(settings.getByRole("tabpanel", { name: "Knowledge" })).toBeTruthy();
        expect(installed).toBe(false);
        fireEvent.click(await settings.findByRole("button", { name: "Download and install" }));
        await settings.findByText(/Both models are ready/);
        fireEvent.click(settings.getByRole("button", { name: "Close" }));
        await waitFor(() => expect(add.hasAttribute("disabled")).toBe(false));
        for (const control of imports) expect(control.hasAttribute("disabled")).toBe(false);
        expect(setup()).toBeNull();
        expect(tools.getByText("5 selected")).toBeTruthy();
      }
      fireEvent.click(add);
      expect(ui.queryByRole("dialog")).toBeNull();
      await waitFor(() => expect(useWorkspace.getState().knowledgeOpen).toBe(false));
      expect(useWorkspace.getState().active).toEqual({ id: "new", workspaceId: "project" });
      expect(useWorkspace.getState().files.new).toBeUndefined();
      expect(useWorkspace.getState().draftSources.new).toEqual(ids);
      expect(post.mock.calls).toEqual([
        ["/api/sessions", { workspaceId: "project" }],
        ["/api/sessions/new/knowledge", { action: "add", ids }],
      ]);
    } finally {
      cleanup();
      client.clear();
      useSettings.getState().close();
      useWorkspace.setState(workspace, true);
      await i18n.changeLanguage(language);
      await setImmediate();
      vi.unstubAllGlobals();
      await window.happyDOM.close();
    }
  },
);
