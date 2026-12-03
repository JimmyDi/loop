import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { useArtifactColumnWidths } from "../../hooks/useArtifactColumnWidths";
import { ArtifactColumns } from "./ArtifactColumns";

const Columns = () => <ArtifactColumns {...useArtifactColumnWidths()} />;

test("resizes one column by pointer and keyboard and restores the saved width", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("localStorage", window.localStorage);
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  try {
    const ui = render(<Columns />);
    const name = ui.getByRole("separator", { name: "Resize Name column" });
    const type = ui.getByRole("separator", { name: "Resize Type column" });
    const width = (handle: HTMLElement) => Number(handle.getAttribute("aria-valuenow"));
    const initial = width(name);
    const typeWidth = width(type);
    name.setPointerCapture = vi.fn();
    name.hasPointerCapture = () => true;
    fireEvent.pointerDown(name, { button: 0, isPrimary: true, pointerId: 1, clientX: 100 });
    fireEvent.pointerMove(name, { pointerId: 1, clientX: 150 });
    expect(width(name)).toBe(initial + 50);
    fireEvent.keyDown(name, { key: "ArrowLeft" });
    expect(width(name)).toBe(initial + 40);
    expect(width(type)).toBe(typeWidth);
    fireEvent.keyDown(type, { key: "Home" });
    expect(width(type)).toBe(Number(type.getAttribute("aria-valuemin")));
    ui.unmount();
    const restored = render(<Columns />);
    expect(width(restored.getByRole("separator", { name: "Resize Name column" }))).toBe(
      initial + 40,
    );
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
