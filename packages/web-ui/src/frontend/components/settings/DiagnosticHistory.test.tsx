import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { DiagnosticHistory } from "./DiagnosticHistory";

test("loads details only for the selected record and discloses older matches on demand", async () => {
  const win = new Window();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  const rows = Array.from(
    { length: 11 },
    (_, index) =>
      ({
        traceId: crypto.randomUUID(),
        revision: "one",
        created: Date.now() - 1000 * index,
        stage: "download",
        code: "ETIMEDOUT",
        module: "voice",
        client: "desktop",
        type: "unknown",
        result: "failed",
      }) as const,
  );
  const { render, cleanup, fireEvent } = await import("@testing-library/react/pure");
  try {
    const ui = render(<DiagnosticHistory rows={rows} onExpired={vi.fn()} />);
    const buttons = () => ui.getAllByRole("button", { name: /Voice.*Download.*ETIMEDOUT.*Failed/ });
    expect(buttons()).toHaveLength(10);
    expect(ui.container.querySelector("pre")).toBeNull();
    fireEvent.click(buttons()[0]!);
    expect(ui.container.querySelector("pre")?.textContent).toContain(rows[0]!.traceId);
    expect(ui.queryByText(/Reports include system/)).toBeNull();
    expect(ui.getByRole("button", { name: "Copy" })).toBeTruthy();
    fireEvent.click(buttons()[1]!);
    expect(buttons()[0]!.getAttribute("aria-expanded")).toBe("false");
    expect(ui.container.querySelectorAll("pre")).toHaveLength(1);
    expect(ui.container.querySelector("pre")?.textContent).toContain(rows[1]!.traceId);
    fireEvent.click(buttons()[1]!);
    expect(ui.container.querySelector("pre")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Show more" }));
    expect(buttons()).toHaveLength(11);
    expect(ui.queryByRole("button", { name: "Show more" })).toBeNull();
  } finally {
    cleanup();
    await win.happyDOM.close();
    vi.unstubAllGlobals();
  }
});
