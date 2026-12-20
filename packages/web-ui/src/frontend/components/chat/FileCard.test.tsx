import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { MessageImageContext } from "../../lib/message-image-context";
import { MarkdownText } from "./MarkdownText";

test("standalone documents offer local actions while inline and line links remain in the text", async () => {
  const window = new Window({ url: "https://example.test" });
  const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ apps: [{ id: "editor", name: "Editor", preferred: true }], chooser: false }),
  );
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("fetch", fetch);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    const view = render(
      <MessageImageContext value="example">
        <MarkdownText
          text={"See [inline](notes.docx)\n\n[Line](readme.md#L4)\n\n[Result](output.docx)"}
        />
      </MessageImageContext>,
    );
    expect(view.container.querySelectorAll(".markdown-text a")).toHaveLength(2);
    expect(await view.findByText("Word")).toBeTruthy();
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
    await window.happyDOM.close();
  }
});
