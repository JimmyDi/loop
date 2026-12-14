import { Window } from "happy-dom";
import { useRef, useState } from "react";
import { expect, test } from "vitest";

import "../../i18n/setup";
import { useVirtualTree } from "../../hooks/useVirtualTree";
import { type ProjectTreeRow, buildTreeRows } from "../../lib/project-tree";
import { ProjectTreeRows } from "./ProjectTreeRows";

test("keeps DOM bounded, preserves keyboard focus through 200 rows and anchors folder toggles", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const files = Array.from({ length: 2_000 }, (_, index) => ({
    name: "file-" + index,
    kind: "file" as const,
  }));
  const Harness = () => {
    const scroll = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const rows = buildTreeRows(new Set(open ? ["folder"] : []), (path) => ({
      entries: path ? files : [{ name: "folder", kind: "directory" }, ...files],
    }));
    const virtual = useVirtualTree(scroll, "browse", rows.length, true);
    return (
      <div ref={scroll} onScroll={virtual.onScroll}>
        <ProjectTreeRows
          rows={rows}
          window={virtual}
          mode="browse"
          onRevealed={() => {}}
          activate={(row: ProjectTreeRow) => {
            if (row.kind === "directory") setOpen(!open);
          }}
          status={() => undefined}
        />
      </div>
    );
  };
  try {
    const ui = render(<Harness />);
    let folder = ui.getByRole("treeitem", { name: "folder" });
    const scroll = folder.parentElement!.parentElement!;
    const relativeTop = () => Number.parseFloat(folder.style.top) - scroll.scrollTop;
    folder.focus();
    const initial = relativeTop();
    fireEvent.keyDown(folder, { key: "ArrowRight" });
    expect(folder.getAttribute("aria-expanded")).toBe("true");
    expect(Math.abs(initial - relativeTop())).toBeLessThanOrEqual(1);
    expect(ui.getAllByRole("treeitem").length).toBeLessThanOrEqual(60);
    for (let index = 0; index < 200; index++) {
      fireEvent.keyDown(window.document.activeElement as unknown as HTMLElement, {
        key: "ArrowDown",
      });
    }
    expect(window.document.activeElement?.getAttribute("aria-label")).toBe("file-199");
    expect(window.document.activeElement?.getAttribute("aria-posinset")).toBe("200");
    expect(window.document.activeElement?.getAttribute("aria-setsize")).toBe("2000");
    expect(scroll.scrollTop).toBeGreaterThan(0);
    expect(ui.getAllByRole("treeitem").length).toBeLessThanOrEqual(60);
    fireEvent.keyDown(window.document.activeElement as unknown as HTMLElement, {
      key: "ArrowLeft",
    });
    folder = ui.getByRole("treeitem", { name: "folder" });
    expect(window.document.activeElement).toBe(folder);
    const beforeCollapse = relativeTop();
    fireEvent.keyDown(folder, { key: "ArrowLeft" });
    expect(folder.getAttribute("aria-expanded")).toBe("false");
    expect(relativeTop()).toBe(beforeCollapse);
    fireEvent.keyDown(folder, { key: "End" });
    expect(window.document.activeElement?.getAttribute("aria-label")).toBe("file-1999");
    fireEvent.keyDown(window.document.activeElement as unknown as HTMLElement, { key: "Home" });
    expect(window.document.activeElement).toBe(ui.getByRole("treeitem", { name: "folder" }));
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
