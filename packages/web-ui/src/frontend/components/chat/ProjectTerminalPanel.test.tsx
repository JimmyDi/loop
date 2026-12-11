import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { disposeDesktopTerminal } from "../../lib/desktop-terminal";
import type { TerminalStatus } from "../../lib/terminal-session";
import { ProjectTerminalPanel } from "./ProjectTerminalPanel";

const { attach, detach, session } = vi.hoisted(() => {
  const detach = vi.fn();
  const attach = vi.fn((_host: HTMLElement, publish: (value: TerminalStatus) => void) => {
    publish({ phase: "ended", code: 7 });
    return detach;
  });
  return { attach, detach, session: vi.fn(() => ({ attach })) };
});
vi.mock("../../lib/terminal-session", () => ({ desktopTerminalSession: session }));

test("attaches only when shown and detaches without closing the terminal on hide", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, render } = await import("@testing-library/react/pure");
  const panel = (visible: boolean) => (
    <ProjectTerminalPanel id="tab" sessionId="chat" visible={visible} />
  );
  try {
    const ui = render(panel(false));
    expect(attach).not.toHaveBeenCalled();
    ui.rerender(panel(true));
    expect(session).toHaveBeenCalledWith("tab", "chat");
    expect(ui.getByRole("status").textContent).toBe("Shell exited (7).");
    ui.rerender(panel(false));
    expect(detach).toHaveBeenCalledOnce();
    ui.rerender(panel(true));
    expect(attach).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    disposeDesktopTerminal("tab");
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
