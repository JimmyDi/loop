import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { LibraryHeader } from "./LibraryHeader";

test("keeps the title and optional action beside the back control without opening a panel", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const onBack = vi.fn();
  try {
    const ui = render(
      <LibraryHeader
        title="Knowledge"
        onBack={onBack}
        trailing={<button type="button">Setup</button>}
      />,
    );
    const header = ui.getByRole("heading", { name: "Knowledge" }).closest("header");
    expect(header?.contains(ui.getByRole("button", { name: "Setup" }))).toBe(true);
    expect(ui.queryByRole("button", { name: "Open panel" })).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Back to chat" }));
    expect(onBack).toHaveBeenCalledOnce();
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
