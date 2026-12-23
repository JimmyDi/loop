import { Window } from "happy-dom";
import { expect, test } from "vitest";

import "../../i18n/setup";
import { usePanelTabs } from "../../hooks/usePanelTabs";
import { removeSessionPanels } from "../../state/panel-tabs-store";
import { useWorkspace } from "../../state/workspace-store";
import { ArtifactsWorkspace } from "./ArtifactsWorkspace";

const scope = "artifacts-preview-test";
const Workspace = () => {
  const panel = usePanelTabs(scope);
  return (
    <ArtifactsWorkspace panel={panel} selecting={false}>
      <div>
        {["first.mp4", "second.mp4"].map((name) => (
          <button
            type="button"
            key={name}
            onClick={() =>
              panel.add({
                id: name,
                title: name,
                content: { kind: "artifact", ref: { sessionId: "source", artifactId: name, name } },
              })
            }
          >
            {name}
          </button>
        ))}
      </div>
    </ArtifactsWorkspace>
  );
};

test("uses the shared panel to switch, hide, resize and close artifact tabs", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const before = useWorkspace.getState();
  const active = { id: "chat", workspaceId: null };
  try {
    before.open(active);
    before.showArtifacts();
    const ui = render(<Workspace />);
    expect(ui.getByRole("heading", { name: "Artifacts" })).toBeTruthy();
    expect(ui.queryByRole("tablist")).toBeNull();
    const open = (name: string) => fireEvent.click(ui.getByRole("button", { name }));
    open("first.mp4");
    open("second.mp4");
    open("first.mp4");
    expect(ui.getAllByRole("tab")).toHaveLength(2);
    expect(ui.getByRole("tabpanel", { name: "first.mp4" })).toBeTruthy();
    const resizer = ui.getByRole("separator");
    const layout = resizer.parentElement!;
    layout.getBoundingClientRect = () => new window.DOMRect(0, 0, 1000, 500);
    fireEvent.keyDown(resizer, { key: "ArrowLeft" });
    expect(resizer.getAttribute("aria-valuenow")).toBe("52");
    open("Close panel");
    expect(ui.queryByRole("tablist")).toBeNull();
    open("Open panel");
    fireEvent.click(ui.getByRole("tab", { name: "second.mp4" }));
    expect(ui.getByRole("tabpanel", { name: "second.mp4" })).toBeTruthy();
    open("Close second.mp4 tab");
    expect(ui.getByRole("tabpanel", { name: "first.mp4" })).toBeTruthy();
    open("Close first.mp4 tab");
    expect(ui.queryByRole("separator")).toBeNull();
    open("Back to chat");
    expect(useWorkspace.getState()).toMatchObject({ active, artifactsOpen: false });
  } finally {
    cleanup();
    useWorkspace.setState(before, true);
    removeSessionPanels([scope]);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
