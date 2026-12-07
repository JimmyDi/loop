import { setImmediate } from "node:timers/promises";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { ArtifactRow } from "./ArtifactRow";

test("keeps row actions separate and uses the standard keyboard menu interaction", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const item = { id: "file", name: "quiz.mp4", size: 200, createdAt: "2026-01-01T00:00:00.000Z" };
  const onPreview = vi.fn();
  const onAdd = vi.fn();
  const onSelect = vi.fn();
  const onFavorite = vi.fn();
  try {
    const ui = render(
      <ArtifactRow
        item={item}
        sessionId="source"
        onPreview={onPreview}
        controls={{
          selection: { checked: false, onSelect },
          pending: false,
          onAdd,
          onReveal: vi.fn(),
          onFavorite,
          onDelete: vi.fn(),
        }}
      />,
    );
    const link = ui.getByRole("link", { name: item.name });
    const add = ui.getByRole("button", { name: "Add quiz.mp4 to task" });
    expect(link.previousElementSibling?.getAttribute("data-type")).toBe("video");
    expect(link.nextElementSibling).toBe(add);
    fireEvent.click(link);
    fireEvent.click(add);
    fireEvent.click(ui.getByRole("checkbox"));
    const reference = { sessionId: "source", artifactId: item.id, name: item.name };
    for (const action of [onPreview, onAdd, onSelect])
      expect(action).toHaveBeenCalledExactlyOnceWith(reference);

    const trigger = ui.getByRole("button", { name: "Actions for quiz.mp4" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(ui.getByRole("menu").parentElement).toBe(window.document.body);
    const favorite = ui.getByRole("menuitem", { name: "Favorite" });
    const deleteItem = ui.getByRole("menuitem", { name: "Delete artifact" });
    expect(window.document.activeElement).toBe(favorite);
    fireEvent.keyDown(favorite, { key: "End" });
    expect(window.document.activeElement).toBe(deleteItem);
    fireEvent.keyDown(deleteItem, { key: "Escape" });
    expect(ui.queryByRole("menu")).toBeNull();
    expect(window.document.activeElement).toBe(trigger);

    fireEvent.click(trigger);
    fireEvent.pointerDown(ui.container);
    expect(ui.queryByRole("menu")).toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(ui.getByRole("menuitem", { name: "Favorite" }));
    expect(onFavorite).toHaveBeenCalledExactlyOnceWith(reference, false);
    expect(ui.queryByRole("menu")).toBeNull();
  } finally {
    cleanup();
    await setImmediate();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
