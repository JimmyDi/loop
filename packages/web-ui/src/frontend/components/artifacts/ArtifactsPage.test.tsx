import { setImmediate } from "node:timers/promises";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { useWorkspace } from "../../state/workspace-store";
import { ArtifactsPage } from "./ArtifactsPage";

test("filters favorites and adds selections from multiple chats to a projectless task", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  const fetch = vi.fn(async () => Response.json({ sessionId: "new-task" }));
  Object.assign(globalThis, { window, document: window.document, fetch });
  const { cleanup, fireEvent, render, waitFor, within } = await import(
    "@testing-library/react/pure"
  );
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const first = {
    id: "a",
    name: "quiz.mp4",
    createdAt: "2026-01-01T00:00:00.000Z",
    size: 123,
    favoritedAt: "2026-01-02T00:00:00.000Z",
  };
  const second = { ...first, id: "b", name: "quiz.pdf", favoritedAt: undefined };
  const before = useWorkspace.getState();
  client.setQueryData(
    ["artifacts"],
    [
      { id: "a-chat", title: "First chat", workspaceId: "some-project", artifacts: [first] },
      { id: "b-chat", title: "Second chat", workspaceId: null, artifacts: [second] },
    ],
  );
  try {
    const ui = render(
      <QueryClientProvider client={client}>
        <ArtifactsPage />
      </QueryClientProvider>,
    );
    const favorites = ui.getByRole("switch", { name: "My favorites", checked: false });
    const search = ui.getByRole("searchbox", { name: "Search files or chats" });
    fireEvent.click(ui.getByRole("button", { name: "All types" }));
    fireEvent.click(ui.getByRole("menuitemradio", { name: "PDF" }));
    expect(ui.queryByText("First chat")).toBeNull();
    fireEvent.change(search, { target: { value: "first" } });
    expect(ui.queryByText("Second chat")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "PDF" }));
    fireEvent.click(ui.getByRole("menuitemradio", { name: "All types" }));
    expect(ui.getByText("First chat")).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(favorites);
    expect(favorites.getAttribute("aria-checked")).toBe("true");
    expect(ui.queryByText("Second chat")).toBeNull();
    fireEvent.click(favorites);
    expect(favorites.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(ui.getByRole("checkbox", { name: "Select quiz.mp4" }));
    expect(ui.queryByText("1 selected")).toBeNull();
    fireEvent.click(ui.getByRole("checkbox", { name: "Select quiz.pdf" }));
    fireEvent.click(
      within(ui.getByRole("group", { name: "2 selected" })).getByRole("button", {
        name: "Add to task",
      }),
    );
    await waitFor(() =>
      expect(useWorkspace.getState().active).toEqual({ id: "new-task", workspaceId: null }),
    );
    expect(fetch).toHaveBeenCalledWith(
      "/api/sessions",
      expect.objectContaining({ body: JSON.stringify({ workspaceId: null }) }),
    );
    expect(useWorkspace.getState().artifactAttachments["new-task"]).toEqual([
      { sessionId: "a-chat", artifactId: "a", name: "quiz.mp4" },
      { sessionId: "b-chat", artifactId: "b", name: "quiz.pdf" },
    ]);
  } finally {
    cleanup();
    client.clear();
    useWorkspace.setState(before);
    await setImmediate();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
