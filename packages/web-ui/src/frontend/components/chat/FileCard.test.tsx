import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { MessageImageContext } from "../../lib/message-image-context";
import { usePanelTabsStore } from "../../state/panel-tabs-store";
import { MarkdownText } from "./MarkdownText";

test("standalone documents offer local actions while inline and line links remain in the text", async () => {
  const window = new Window({ url: "https://example.test" });
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.endsWith("/project-files/open"))
      return Response.json({ kind: "file", path: body, id: "preview" });
    if (body.action === "list")
      return Response.json({
        apps: [{ id: "editor", name: "Editor", preferred: true }],
        chooser: false,
      });
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("fetch", fetch);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    const view = render(
      <MessageImageContext value="example">
        <MarkdownText
          text={"See [inline](notes%20draft.DOCX)\n\n[Line](readme.md#L4)\n\n[Result](output.docx)"}
        />
      </MessageImageContext>,
    );
    expect(view.container.querySelectorAll(".markdown-text a")).toHaveLength(2);
    expect(await view.findByText("Word")).toBeTruthy();
    fireEvent.click(view.getByRole("link", { name: "inline" }));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    fireEvent.click(view.getByRole("link", { name: "output.docx Word" }));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    expect(
      fetch.mock.calls
        .filter(([url]) => url.includes("/files/actions?"))
        .map(([url, options]) => [url, JSON.parse(String(options.body))]),
    ).toEqual([
      ["/api/sessions/example/files/actions?path=notes%20draft.DOCX", { action: "open" }],
      ["/api/sessions/example/files/actions?path=output.docx", { action: "open" }],
    ]);
    expect(usePanelTabsStore.getState().panels.example).toBeUndefined();
    fetch.mockClear();
    const toggle = () => fireEvent.click(view.getByRole("button", { name: "Open with" }));
    fireEvent.click(view.getByRole("button", { name: "Open" }));
    await vi.waitFor(() =>
      expect(view.getByRole("button", { name: "Open" }).hasAttribute("disabled")).toBe(false),
    );
    toggle();
    const item = await view.findByRole("menuitem", { name: "Editor (Default)" });
    expect(view.getByRole("menuitem", { name: "Download a copy" }).getAttribute("download")).toBe(
      "output.docx",
    );
    fireEvent.click(item);
    await vi.waitFor(() =>
      expect(view.getByRole("button", { name: "Open" }).hasAttribute("disabled")).toBe(false),
    );
    toggle();
    fireEvent.click(await view.findByRole("menuitem", { name: "Show in folder" }));
    await vi.waitFor(() =>
      expect(view.getByRole("button", { name: "Open" }).hasAttribute("disabled")).toBe(false),
    );
    expect(fetch.mock.calls.map(([, options]) => JSON.parse(String(options.body)))).toEqual([
      { action: "open" },
      { action: "list" },
      { action: "open", id: "editor" },
      { action: "list" },
      { action: "reveal" },
    ]);
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    usePanelTabsStore.setState({ panels: {} });
    await window.happyDOM.close();
  }
});

test("remote document links and cards offer downloads", async () => {
  const window = new Window({ url: "https://example.test" });
  const remote = window.document.createElement("meta");
  remote.name = "loop-remote";
  window.document.head.append(remote);
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, cleanup } = await import("@testing-library/react/pure");
  try {
    const view = render(
      <MessageImageContext value="example">
        <MarkdownText text={"See [inline](notes.docx)\n\n[Result](output.docx)"} />
      </MessageImageContext>,
    );
    expect(view.getByRole("link", { name: "inline" }).hasAttribute("download")).toBe(true);
    const link = await view.findByRole("link", { name: "Download" });
    expect(link.getAttribute("download")).toBe("output.docx");
    expect(view.queryByRole("button", { name: "Open" })).toBeNull();
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
