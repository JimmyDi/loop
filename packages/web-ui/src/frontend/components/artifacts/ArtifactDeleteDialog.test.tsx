import { setImmediate } from "node:timers/promises";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { usePanelTabsStore } from "../../state/panel-tabs-store";
import { ArtifactsPage } from "./ArtifactsPage";

test("confirms removal of the final artifact and closes its preview", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  const fetch = vi.fn(async (_input: unknown, init?: RequestInit) =>
    init?.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json([]),
  );
  Object.assign(globalThis, { window, document: window.document, fetch });
  const { cleanup, fireEvent, render, waitFor, within } = await import(
    "@testing-library/react/pure"
  );
  const before = usePanelTabsStore.getState();
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(
    ["artifacts"],
    [
      {
        id: "source",
        title: "Source chat",
        workspaceId: null,
        artifacts: [
          { id: "output", name: "quiz.mp4", size: 12, createdAt: "2026-01-01T00:00:00Z" },
        ],
      },
    ],
  );
  try {
    const ui = render(
      <QueryClientProvider client={client}>
        <ArtifactsPage />
      </QueryClientProvider>,
    );
    fireEvent.click(ui.getByRole("link", { name: "quiz.mp4" }));
    expect(usePanelTabsStore.getState().panels.artifacts?.tabs).toHaveLength(1);
    const prompt = () => {
      fireEvent.click(ui.getByRole("button", { name: "Actions for quiz.mp4" }));
      fireEvent.click(ui.getByRole("menuitem", { name: "Delete artifact" }));
      return within(ui.getByRole("dialog", { name: "Delete artifact" }));
    };
    fireEvent.click(prompt().getByRole("button", { name: "Cancel" }));
    expect(fetch).not.toHaveBeenCalled();
    expect(ui.getByRole("link", { name: "quiz.mp4" })).toBeTruthy();
    fireEvent.click(prompt().getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(ui.queryByText("Source chat")).toBeNull());
    expect(ui.queryByRole("link", { name: "quiz.mp4" })).toBeNull();
    expect(usePanelTabsStore.getState().panels.artifacts).toBeUndefined();
    expect(fetch).toHaveBeenCalledWith(
      "/api/sessions/source/artifacts/output",
      expect.objectContaining({ method: "DELETE" }),
    );
  } finally {
    cleanup();
    client.clear();
    usePanelTabsStore.setState(before);
    await setImmediate();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
