import { Window } from "happy-dom";
import { expect, test } from "vitest";

import "../../i18n/setup";
import { useWorkspace } from "../../state/workspace-store";
import { SidebarUtilities } from "./SidebarUtilities";

test("opens Artifacts from the control immediately below Automation", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const before = useWorkspace.getState();
  try {
    const ui = render(<SidebarUtilities />);
    const automation = ui.getByRole("button", { name: "Automation" });
    const artifacts = ui.getByRole("button", { name: "Artifacts" });
    expect(ui.getAllByRole("button")).toEqual([automation, artifacts]);
    fireEvent.click(automation);
    fireEvent.click(artifacts);
    expect(useWorkspace.getState()).toMatchObject({ artifactsOpen: true, automation: false });
  } finally {
    cleanup();
    useWorkspace.setState(before);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
