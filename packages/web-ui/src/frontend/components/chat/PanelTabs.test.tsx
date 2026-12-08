import { Window } from "happy-dom";
import { test, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PanelTabs } from "./PanelTabs";
import { i18n } from "../../i18n/setup";
import { usePanelTabs } from "../../hooks/usePanelTabs";
import { removeSessionPanels } from "../../state/panel-tabs-store";
test("tab labels omit version suffixes", () => {
  expect(
    renderToStaticMarkup(
      <PanelTabs
        tabs={[{ id: "p", title: "Plan", content: null }]}
        active="p"
        select={() => {}}
        closeTabs={() => {}}
      />,
    ),
  ).toContain("Plan");
});

test("closes the requested tabs from the pointer and keyboard menu", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { act, render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const language = i18n.language;
  const scope = "tab-menu-test";
  const View = () => {
    const panel = usePanelTabs(scope);
    return (
      <>
        <button
          onClick={() => {
            for (const title of ["First", "Second", "Third"]) {
              panel.add({ id: title, title, content: { kind: "plan", planId: title } });
            }
          }}
        >
          Open tabs
        </button>
        {panel.open && <PanelTabs {...panel} />}
      </>
    );
  };
  try {
    await i18n.changeLanguage("en");
    const view = render(<View />);
    const openTabs = view.getByRole("button", { name: "Open tabs" });
    const tab = (name: string) => view.getByRole("tab", { name });
    const item = (name: string) => view.getByRole("menuitem", { name });
    const titles = () => view.queryAllByRole("tab").map((tab) => tab.textContent);
    fireEvent.click(openTabs);
    fireEvent.contextMenu(tab("Third"), { clientX: 300, clientY: 70 });
    expect(item("Close tabs to the right").hasAttribute("disabled")).toBe(true);
    expect(window.document.activeElement).toBe(item("Close"));
    fireEvent.keyDown(item("Close"), { key: "ArrowUp" });
    expect(window.document.activeElement).toBe(item("Close all tabs"));
    fireEvent.keyDown(item("Close all tabs"), { key: "Escape" });
    expect(view.queryByRole("menu")).toBeNull();
    expect(window.document.activeElement).toBe(tab("Third"));

    fireEvent.contextMenu(tab("Second"));
    expect(tab("Third").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(item("Close tabs to the right"));
    expect(titles()).toEqual(["First", "Second"]);
    expect(tab("Second").getAttribute("aria-selected")).toBe("true");
    expect(window.document.activeElement).toBe(tab("Second"));

    fireEvent.keyDown(tab("Second"), { key: "F10", shiftKey: true });
    fireEvent.keyDown(item("Close"), { key: "o" });
    expect(titles()).toEqual(["Second"]);
    fireEvent.contextMenu(tab("Second"));
    expect(item("Close other tabs").hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(item("Close"), { key: "o" });
    expect(view.queryByRole("menu")).not.toBeNull();
    fireEvent.pointerDown(openTabs);
    expect(view.queryByRole("menu")).toBeNull();

    fireEvent.click(openTabs);
    fireEvent.contextMenu(tab("First"));
    fireEvent.keyDown(item("Close"), { key: "w" });
    expect(titles()).toEqual(["Second", "Third"]);
    expect(tab("Third").getAttribute("aria-selected")).toBe("true");
    fireEvent.contextMenu(tab("Second"));
    act(() => removeSessionPanels([scope]));
    expect(view.queryByRole("menu")).toBeNull();
    fireEvent.click(openTabs);
    expect(view.queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(tab("Second"));
    fireEvent.click(item("Close all tabs"));
    expect(titles()).toEqual([]);
    expect(view.queryByRole("menu")).toBeNull();
  } finally {
    cleanup();
    removeSessionPanels([scope]);
    await i18n.changeLanguage(language);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
