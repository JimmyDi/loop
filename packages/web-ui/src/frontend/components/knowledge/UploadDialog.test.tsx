import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import "../../i18n/library";
import { UploadDialog } from "./UploadDialog";

test("shows pending files alongside the active import and stops the animation on completion", () => {
  const render = (done: boolean) =>
    renderToStaticMarkup(
      <UploadDialog
        close={vi.fn()}
        describe={String}
        batch={{
          phase: done ? "done" : "processing",
          cancel: vi.fn(),
          entries: [
            {
              name: "first.pdf",
              state: done ? "success" : "active",
              progress: { page: 2, total: 4 },
            },
            { name: "second.pdf", state: done ? "failed" : "waiting", error: "reason" },
          ],
        }}
      />,
    );
  const html = render(false);
  expect(html).toContain('role="progressbar"');
  expect(html).toContain("second.pdf");
  expect(html).toContain('data-state="loading"');
  expect(html).toContain('class="import-progress"');
  expect(html).not.toContain('class="import-summary"');
  const complete = render(true);
  expect(complete).toContain('class="import-summary"');
  expect(complete).toContain('class="import-failures"');
  expect(complete).not.toContain('role="progressbar"');
  expect(complete).toContain('data-state="completed"');
  expect(complete).toContain('class="import-error">reason');
});

test("limits the viewport to five rows and windows large batches through the final file", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    const entries = Array.from({ length: 10000 }, (_, i) => ({
      name: i + ".pdf",
      state: "failed" as const,
      error: "reason",
    }));
    const ui = render(
      <UploadDialog
        batch={{ entries, phase: "done", cancel: vi.fn() }}
        close={vi.fn()}
        describe={String}
      />,
    );
    const list = ui.getByRole("list");
    const viewport = list.parentElement!;
    const height = parseFloat((list.firstElementChild as HTMLElement).style.height);
    expect(viewport.style.maxHeight).toBe(5 * height + "px");
    expect(list.childElementCount).toBeLessThanOrEqual(9);
    expect(ui.getByText("0.pdf").nextElementSibling?.textContent).toBe("reason");
    viewport.scrollTop = (entries.length - 5) * height;
    fireEvent.scroll(viewport);
    expect(ui.queryByRole("tooltip")).toBeNull();
    expect(ui.queryByText("0.pdf")).toBeNull();
    expect(ui.getByText("9999.pdf").closest("li")?.getAttribute("aria-posinset")).toBe("10000");
    expect(list.childElementCount).toBeLessThanOrEqual(9);
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
