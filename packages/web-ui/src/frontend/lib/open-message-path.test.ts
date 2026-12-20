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
    await openMessagePath("example", "/api/sessions/example/files?path=notes.docx");
    expect(request).toHaveBeenCalledTimes(3);
    expect(usePanelTabsStore.getState().panels.example).toBe(state);
  } finally {
    vi.unstubAllGlobals();
    usePanelTabsStore.setState({ panels: {} });
  }
});

test("shows a file action error instead of requesting an unsupported preview", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ kind: "file", path: "/tmp/report.docx", id: "preview" }))
    .mockResolvedValueOnce(Response.json({ code: "operation_failed" }, { status: 500 }));
  vi.stubGlobal("fetch", request);
  try {
    await openMessagePath("example", "/api/sessions/example/files?path=report.docx");
    expect(request).toHaveBeenCalledTimes(2);
    expect(usePanelTabsStore.getState().panels.example?.tabs[0]?.content).toMatchObject({
      kind: "linked-file",
      path: "/tmp/report.docx",
      link: undefined,
      error: { code: "file_open_failed" },
    });
  } finally {
    vi.unstubAllGlobals();
    usePanelTabsStore.setState({ panels: {} });
  }
});
