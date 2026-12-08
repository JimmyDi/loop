import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { PanelLauncher } from "./PanelLauncher";

test("the new tab opens Files from the launcher card", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const openFiles = vi.fn();
  try {
    const ui = render(<PanelLauncher openFiles={openFiles} />);
    expect(ui.getByRole("heading", { name: "Open" })).toBeTruthy();
    fireEvent.click(ui.getByRole("button", { name: "Files" }));
    expect(openFiles).toHaveBeenCalledOnce();
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
