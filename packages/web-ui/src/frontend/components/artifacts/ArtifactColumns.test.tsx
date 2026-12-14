import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { useArtifactColumnWidths } from "../../hooks/useArtifactColumnWidths";
import { ArtifactColumns } from "./ArtifactColumns";

const Columns = ({ layout }: { layout: "library" | "panel" }) => (
  <ArtifactColumns sizing={useArtifactColumnWidths(layout)} />
);

test.each(["library", "panel"] as const)(
  "resizes columns and restores %s widths",
  async (layout) => {
    const window = new Window();
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", window.document);
    vi.stubGlobal("localStorage", window.localStorage);
    const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
    try {
      const ui = render(<Columns layout={layout} />);
      expect(ui.container.querySelector(".artifact-columns > :last-child")?.textContent).toBe(
        "Size",
      );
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
      const restored = render(<Columns layout={layout} />);
      expect(width(restored.getByRole("separator", { name: "Resize Name column" }))).toBe(
        initial + 40,
      );
    } finally {
      cleanup();
      vi.unstubAllGlobals();
      await window.happyDOM.close();
    }
  },
);

test.each([
  { saved: { name: 116 }, expected: 240 },
  { saved: { name: 214 }, expected: 214 },
  { saved: { name: 116, version: 1 }, expected: 116 },
])("restores the session panel Name width from $saved", async ({ saved, expected }) => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("localStorage", window.localStorage);
  const { cleanup, render } = await import("@testing-library/react/pure");
  try {
    const key = "loop.web.sessionArtifactColumnWidths";
    window.localStorage.setItem(key, JSON.stringify({ ...saved, type: 105 }));
    const ui = render(<Columns layout="panel" />);
    expect(
      ui.getByRole("separator", { name: "Resize Name column" }).getAttribute("aria-valuenow"),
    ).toBe(String(expected));
    expect(JSON.parse(window.localStorage.getItem(key)!)).toMatchObject({
      name: expected,
      type: 105,
      version: 1,
    });
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
