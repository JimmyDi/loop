import { Window } from "happy-dom";
import { expect, test } from "vitest";

import "../../i18n/setup";
import { useWorkspace } from "../../state/workspace-store";
import { ArtifactsHeader } from "./ArtifactsHeader";

test("returns to the selected chat when closing Artifacts", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const before = useWorkspace.getState();
  const active = { id: "chat", workspaceId: null };
  try {
    before.open(active);
    before.showArtifacts();
    const ui = render(<ArtifactsHeader />);
    expect(ui.getByRole("heading", { name: "Artifacts" })).toBeTruthy();
    fireEvent.click(ui.getByRole("button", { name: "Back to chat" }));
    expect(useWorkspace.getState()).toMatchObject({ active, artifactsOpen: false });
  } finally {
    cleanup();
    useWorkspace.setState(before);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
