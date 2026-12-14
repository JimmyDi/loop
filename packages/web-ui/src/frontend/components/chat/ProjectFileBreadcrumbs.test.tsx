import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { ProjectFileBreadcrumbs } from "./ProjectFileBreadcrumbs";

test("keeps both ends of an overflowing breadcrumb and restores intermediate folders when it grows", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    ResizeObserver: globalThis.ResizeObserver,
  };
  let width = 130;
  let resize = () => {};
  const bounds = vi
    .spyOn(window.HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      return new window.DOMRect(0, 0, this.className === "project-files-path" ? width : 300, 20);
    });
  class Observer {
    constructor(callback: () => void) {
      resize = callback;
    }
    observe() {}
    disconnect() {}
  }
  Object.assign(globalThis, { window, document: window.document, ResizeObserver: Observer });
  const { act, cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const path = "start/middle-one/middle-two/end.ts";
  const reveal = vi.fn();
  try {
    const ui = render(<ProjectFileBreadcrumbs path={path} reveal={reveal} />);
    const nav = ui.getByRole("navigation", { name: "File path" });
    expect(nav.title).toBe(path);
    expect(ui.getByText("...")).toBeTruthy();
    expect(nav.querySelector("[aria-current=page]")?.textContent).toBe("end.ts");
    expect(ui.queryByRole("button", { name: "middle-one" })).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "start" }));
    expect(reveal).toHaveBeenLastCalledWith("start");
    width = 400;
    act(resize);
    expect(ui.queryByText("...")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "middle-two" }));
    expect(reveal).toHaveBeenLastCalledWith("start/middle-one/middle-two");
  } finally {
    cleanup();
    bounds.mockRestore();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
