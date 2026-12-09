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

test("closes the requested tabs from the right-click menu", async () => {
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
    fireEvent.keyDown(tab("Third"), { key: "F10", shiftKey: true });
    fireEvent.contextMenu(tab("Third"), { button: 0 });
    expect(view.queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(tab("Third"), { button: 2, clientX: 300, clientY: 70 });
    expect(item("Close tabs to the right").hasAttribute("disabled")).toBe(true);
    expect(item("Close").hasAttribute("disabled")).toBe(false);
    expect(item("Close other tabs").hasAttribute("disabled")).toBe(false);
    expect(item("Close all tabs").hasAttribute("disabled")).toBe(false);
    const menu = view.getByRole("menu");
    expect(menu.querySelector("kbd, [aria-keyshortcuts]")).toBeNull();
    expect(document.activeElement?.closest('[role="menu"]')).toBeNull();
    fireEvent.keyDown(menu, { key: "w" });
    fireEvent.keyDown(menu, { key: "o" });
    expect(titles()).toEqual(["First", "Second", "Third"]);
    fireEvent.pointerDown(openTabs);
    expect(view.queryByRole("menu")).toBeNull();

    fireEvent.contextMenu(tab("Second"), { button: 2 });
    expect(tab("Third").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(item("Close tabs to the right"));
    expect(titles()).toEqual(["First", "Second"]);
    expect(tab("Second").getAttribute("aria-selected")).toBe("true");

    fireEvent.contextMenu(tab("First"), { button: 2 });
    fireEvent.click(item("Close other tabs"));
    expect(titles()).toEqual(["First"]);
    expect(tab("First").getAttribute("aria-selected")).toBe("true");
    fireEvent.contextMenu(tab("First"), { button: 2 });
    expect(item("Close").hasAttribute("disabled")).toBe(false);
    for (const label of ["Close other tabs", "Close tabs to the right", "Close all tabs"]) {
      expect(item(label).hasAttribute("disabled")).toBe(true);
      fireEvent.click(item(label));
    }
    expect(titles()).toEqual(["First"]);
    fireEvent.click(item("Close"));
    expect(titles()).toEqual([]);
    expect(view.queryByRole("menu")).toBeNull();

    fireEvent.click(openTabs);
    fireEvent.contextMenu(tab("First"), { button: 2 });
    fireEvent.click(item("Close"));
    expect(titles()).toEqual(["Second", "Third"]);
    expect(tab("Third").getAttribute("aria-selected")).toBe("true");
    fireEvent.contextMenu(tab("Second"), { button: 2 });
    act(() => removeSessionPanels([scope]));
    expect(view.queryByRole("menu")).toBeNull();
    fireEvent.click(openTabs);
    expect(view.queryByRole("menu")).toBeNull();
    fireEvent.contextMenu(tab("Second"), { button: 2 });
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
