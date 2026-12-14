import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { ArtifactTypeFilter } from "./ArtifactTypeFilter";

test("opens the type menu, marks the active choice, and restores trigger focus", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const onChange = vi.fn();
  try {
    const ui = render(<ArtifactTypeFilter value="pdf" onChange={onChange} />);
    const trigger = ui.getByRole("button", { name: "PDF" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const pdf = ui.getByRole("menuitemradio", { name: "PDF" });
    expect(pdf.getAttribute("aria-checked")).toBe("true");
    expect(ui.getAllByRole("menuitemradio")).toHaveLength(12);
    const allTypes = ui.getByRole("menuitemradio", { name: "All types" });
    expect(document.activeElement).toBe(allTypes);
    fireEvent.keyDown(allTypes, { key: "ArrowDown" });
    const documentType = ui.getByRole("menuitemradio", { name: "Document" });
    expect(document.activeElement).toBe(documentType);
    fireEvent.click(documentType);
    expect(onChange).toHaveBeenCalledWith("document");
    expect(ui.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
