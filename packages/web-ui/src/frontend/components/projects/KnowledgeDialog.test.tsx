import { expect, test, vi } from "vitest";
import { Window } from "happy-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { i18n } from "../../i18n/setup";
import { KnowledgeDialog } from "./KnowledgeDialog";

test("add a collection and disable it without closing the project dialog", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const language = i18n.language;
  try {
    await i18n.changeLanguage("en");
    const requests: unknown[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      if (init.body) requests.push(JSON.parse(String(init.body)));
      return Response.json({
        embedding: false,
        bases: requests.length
          ? [{ id: "one", source: "docs", enabled: requests.length === 1, files: 2, hybrid: false }]
          : [],
      });
    });
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgeDialog project={{ id: "p", name: "Example", cwd: "." }} onClose={() => {}} />
      </QueryClientProvider>,
    );
    fireEvent.change(ui.getByLabelText("Project path"), { target: { value: "docs" } });
    const button = await ui.findByRole("button", { name: "Add and index" });
    await vi.waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
    fireEvent.click(button);
    fireEvent.click(await ui.findByRole("button", { name: "Disable" }));
    expect(await ui.findByRole("button", { name: "Enable" })).toBeTruthy();
    expect(requests).toEqual([
      { action: "add", source: "docs" },
      { action: "disable", id: "one" },
    ]);
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
