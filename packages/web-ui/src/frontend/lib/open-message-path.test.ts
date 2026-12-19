import { expect, test, vi } from "vitest";

import { usePanelTabsStore } from "../state/panel-tabs-store";
import { openMessagePath } from "./open-message-path";

test("reuses a session file tab for line jumps and skips directory tabs", async () => {
  const request = vi.fn(async () =>
    Response.json({ kind: "file", path: "src/file.ts", id: "preview" }),
  );
  vi.stubGlobal("fetch", request);
  try {
    const href = "/api/sessions/example/files?path=src%2Ffile.ts";
    await openMessagePath("example", href);
    await openMessagePath("example", href + "#L24");
    expect(request).toHaveBeenLastCalledWith(
      "/api/sessions/example/project-files/open",
      expect.objectContaining({ method: "POST", body: JSON.stringify("src/file.ts") }),
    );
    const state = usePanelTabsStore.getState().panels.example!;
    expect(state.open).toBe(true);
    expect(state.tabs).toHaveLength(1);
    expect(state.active).toBe(state.tabs[0]?.id);
    expect(state.tabs[0]?.content).toMatchObject({ kind: "linked-file", line: 24 });
    request.mockResolvedValueOnce(Response.json({ kind: "directory" }));
    await openMessagePath("example", "/api/sessions/example/files?path=src%2F");
    expect(usePanelTabsStore.getState().panels.example).toBe(state);
  } finally {
    vi.unstubAllGlobals();
    usePanelTabsStore.setState({ panels: {} });
  }
});
