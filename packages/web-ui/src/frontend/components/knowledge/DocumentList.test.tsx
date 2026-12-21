import { setImmediate } from "node:timers/promises";
import { expect, test, vi } from "vitest";
import { Window } from "happy-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { i18n } from "../../i18n/setup";
import { KnowledgePage } from "./KnowledgePage";

test("document row context actions distinguish forgetting and deleting", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const language = i18n.language;
  try {
    await i18n.changeLanguage("en");
    vi.stubGlobal("fetch", async () =>
      Response.json({
        documents: [{ id: "one", name: "guide.md", size: 4, viewed: 1, created: 1 }],
        limits: { documentBytes: 1048576, nameCharacters: 32, documents: 10 },
      }),
    );
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgePage />
      </QueryClientProvider>,
    );
    fireEvent.contextMenu(await ui.findByText("guide.md"));
    expect(ui.getAllByRole("menuitem").map((row) => row.textContent)).toEqual([
      "Open",
      "Copy link",
      "Rename",
      "Remove from recent",
    ]);
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(ui.getByRole("button", { name: "My documents" }));
    fireEvent.click(ui.getByRole("button", { name: "More actions" }));
    fireEvent.click(ui.getByRole("menuitem", { name: "Delete document" }));
    expect(ui.getByRole("dialog").textContent).toContain("Copies already attached");
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    await setImmediate();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
