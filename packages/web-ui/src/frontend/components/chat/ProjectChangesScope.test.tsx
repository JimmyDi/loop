import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { ProjectChangesScope } from "./ProjectChangesScope";

test("loads history and pull requests only when their submenus open", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  const id = "a".repeat(40);
  const read = vi.fn(async (url: string) =>
    Response.json(
      url.endsWith("/commits")
        ? [{ id, title: "Example commit", date: "2026-01-01T00:00:00Z" }]
        : {
            kind: "ready",
            pulls: [
              {
                number: 7,
                title: "Example pull request",
                head: "feature",
                base: "main",
                url: "https://github.com/example/sample/pull/7",
              },
            ],
          },
    ),
  );
  Object.assign(globalThis, { window, document: window.document, fetch: read });
  const { act, cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const select = vi.fn();
  try {
    const ui = render(
      <QueryClientProvider client={client}>
        <ProjectChangesScope scope="uncommitted" sessionId="example" select={select}>
          +1
        </ProjectChangesScope>
      </QueryClientProvider>,
    );
    const trigger = ui.getByRole("button", { name: "Uncommitted" });
    fireEvent.click(trigger);
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("menuitem", { name: "Unstaged" }));
    expect(select).toHaveBeenLastCalledWith("unstaged");
    fireEvent.click(trigger);
    fireEvent.click(ui.getByRole("menuitem", { name: "Committed" }));
    fireEvent.click(await ui.findByRole("menuitem", { name: /Example commit/ }));
    expect(select).toHaveBeenLastCalledWith({ commit: id, title: "Example commit" });
    fireEvent.click(trigger);
    fireEvent.click(ui.getByRole("menuitem", { name: "Pull requests" }));
    const pull = await ui.findByRole("menuitem", { name: /Example pull request/ });
    expect(pull.getAttribute("href")).toBe("https://github.com/example/sample/pull/7");
    expect(read.mock.calls.map(([url]) => url.split("/").at(-1))).toEqual(["commits", "pulls"]);
  } finally {
    await act(async () => {
      cleanup();
      await client.cancelQueries();
      client.clear();
    });
    await window.happyDOM.close();
    Object.assign(globalThis, previous);
  }
});
