import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import { ResourceInfo } from "./ResourceInfo";

test("click details stay in the dialog until dismissed without closing settings", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const onKeyDown = vi.fn();
  try {
    const ui = render(
      <dialog open onKeyDown={onKeyDown}>
        <ResourceInfo label="Model details">Example model</ResourceInfo>
      </dialog>,
    );
    const button = ui.getByRole("button", { name: "Model details" });
    fireEvent.focus(button);
    fireEvent.mouseEnter(button);
    expect(ui.queryByRole("tooltip")).toBeNull();
    fireEvent.click(button);
    fireEvent.mouseLeave(button);
    const tooltip = ui.getByRole("tooltip");
    expect(tooltip.textContent).toBe("Example model");
    expect(tooltip.parentElement).toBe(ui.getByRole("dialog"));
    expect(button.getAttribute("aria-describedby")).toBe(tooltip.id);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(button, { key: "Escape" });
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(ui.queryByRole("tooltip")).toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    fireEvent.blur(button);
    expect(ui.queryByRole("tooltip")).toBeNull();
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
