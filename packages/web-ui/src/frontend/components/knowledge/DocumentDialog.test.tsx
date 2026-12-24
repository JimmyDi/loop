import { setImmediate } from "node:timers/promises";
import { expect, test, vi } from "vitest";
import { Window } from "happy-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { i18n } from "../../i18n/setup";
import { KnowledgePage } from "./KnowledgePage";

test("keeps the draft if models disappear before saving and resumes after setup", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup, waitFor } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const language = i18n.language;
  try {
    await i18n.changeLanguage("en");
    const post = vi.fn();
    let installed = true;
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      if (init.body) {
        post(JSON.parse(String(init.body)));
        if (!installed)
          return Response.json({ code: "knowledge_models_required" }, { status: 409 });
      }
      return Response.json({
        documents: [],
        models: { installed, phase: "idle", components: [] },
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
    await ui.findByText(/1 GiB per file and 1 MiB of text/);
    fireEvent.click(ui.getByRole("button", { name: "New" }));
    expect(ui.getByLabelText("Document name").getAttribute("maxlength")).toBe("32");
    const save = ui.getByRole("button", { name: "Save" });
    expect(save.hasAttribute("disabled")).toBe(true);
    fireEvent.change(ui.getByLabelText("Document name"), { target: { value: "Guide" } });
    fireEvent.change(ui.getByLabelText("Document content"), { target: { value: "An example" } });
    installed = false;
    fireEvent.click(save);
    await ui.findByRole("alert");
    expect(save.hasAttribute("disabled")).toBe(true);
    expect(ui.getByRole("button", { name: "Set up" })).toBeTruthy();
    fireEvent.submit(save.closest("form")!);
    expect(post).toHaveBeenCalledTimes(1);
    installed = true;
    await client.invalidateQueries({ queryKey: ["library"] });
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(ui.queryByRole("dialog")).toBeNull());
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ action: "create", name: "Guide", text: "An example" }),
    );
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
