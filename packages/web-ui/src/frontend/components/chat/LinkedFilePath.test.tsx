import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { LinkedFilePath } from "./LinkedFilePath";

test("shows the basename and toggles a selectable path without losing the line suffix", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { cleanup, render, fireEvent } = await import("@testing-library/react/pure");
  const path = "/workspace/docs/notes.v2.md";
  try {
    const ui = render(<LinkedFilePath path={path} line={30} />);
    expect(ui.getByText("notes.v2.md#L30")).toBeTruthy();
    expect(ui.queryByText(path)).toBeNull();
    const toggle = ui.getByRole("button", { name: "Full file path", expanded: false });
    fireEvent.click(toggle);
    const full = ui.getByText(path);
    expect(toggle.getAttribute("aria-controls")).toBe(full.id);
    fireEvent.pointerDown(full);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(ui.queryByText(path)).toBeNull();
    expect(document.activeElement).toBe(toggle);
    fireEvent.click(toggle);
    fireEvent.pointerDown(document.body);
    expect(ui.queryByText(path)).toBeNull();
    ui.rerender(<LinkedFilePath path={String.raw`C:\project\agent.ts`} />);
    expect(ui.getByText("agent.ts")).toBeTruthy();
    ui.rerender(<LinkedFilePath path="README.md" />);
    expect(ui.queryByRole("button")).toBeNull();
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
