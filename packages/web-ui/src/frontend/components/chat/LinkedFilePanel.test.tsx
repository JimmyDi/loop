import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { ApiError } from "../../lib/api";
import { LinkedFilePanel } from "./LinkedFilePanel";

test("keeps the target visible when a link cannot be opened", () => {
  const html = renderToStaticMarkup(
    <LinkedFilePanel
      sessionId="example"
      visible
      content={{
        kind: "linked-file",
        path: "missing.ts",
        line: 3,
        error: new ApiError("project_file_not_found", "Unavailable", 404),
      }}
    />,
  );
  expect(html).toContain("missing.ts#L3");
  expect(html).toContain('role="alert"');
});

test("shows the resolved path and working directory hint for missing linked targets", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("fetch", async () =>
    Response.json({ code: "project_file_not_found" }, { status: 404 }),
  );
  const { cleanup, render, fireEvent } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  try {
    const ui = render(
      <QueryClientProvider client={client}>
        <LinkedFilePanel
          sessionId="example"
          visible
          content={{ kind: "linked-file", path: "project/missing.ts", link: "target", line: 30 }}
        />
      </QueryClientProvider>,
    );
    await ui.findByText("Could not open file or folder");
    expect(ui.container.textContent).toContain("missing.ts#L30");
    fireEvent.click(ui.getByRole("button", { name: "Full file path" }));
    expect(ui.getByText("project/missing.ts")).toBeTruthy();
    expect(ui.container.textContent).toContain("working directory");
    expect(ui.queryByRole("alert")).toBeNull();
  } finally {
    cleanup();
    client.clear();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("linked text wraps by default and toggles without replacing the preview", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { cleanup, render, fireEvent } = await import("@testing-library/react/pure");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(["project-file-preview", "example", { link: "target" }, 0], {
    kind: "text",
    text: "long".repeat(200),
  });
  try {
    const ui = render(
      <QueryClientProvider client={client}>
        <LinkedFilePanel
          sessionId="example"
          visible
          content={{ kind: "linked-file", path: "notes.txt", link: "target" }}
        />
      </QueryClientProvider>,
    );
    expect(ui.queryByRole("button", { name: "Markdown preview" })).toBeNull();
    const toggle = ui.getByRole("button", { name: "Wrap lines", pressed: true });
    const preview = ui.container.querySelector(".project-files-preview")!;
    const code = preview.querySelector("pre");
    expect(toggle.closest("header")?.textContent).toContain("notes.txt");
    expect(toggle.getAttribute("aria-controls")).toBe(preview.id);
    expect(preview.getAttribute("data-wrap")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(preview.getAttribute("data-wrap")).toBe("false");
    fireEvent.click(toggle);
    expect(preview.getAttribute("data-wrap")).toBe("true");
    expect(preview.querySelector("pre")).toBe(code);
  } finally {
    cleanup();
    client.clear();
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});

test("Markdown opens rendered, toggles to exact source and follows repeated line jumps", async () => {
  const { JSDOM } = await import("jsdom");
  const { window } = new JSDOM("<!doctype html><html><body></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  window.HTMLElement.prototype.scrollTo = vi.fn();
  const writeText = vi.fn(async (_text: string) => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const { cleanup, render, fireEvent, act } = await import("@testing-library/react/pure");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const text = [
    "# Notes",
    "",
    "**Hello**",
    "",
    "| A | B |",
    "| --- | --- |",
    "| 1 | 2 |",
    "",
    "<script>unsafe()</script>",
  ].join(String.fromCharCode(10));
  client.setQueryData(["project-file-preview", "example", { link: "target" }, 0], {
    kind: "text",
    text,
  });
  const panel = (jump?: string) => (
    <QueryClientProvider client={client}>
      <LinkedFilePanel
        sessionId="example"
        visible
        content={{
          kind: "linked-file",
          path: "README.MD",
          link: "target",
          line: jump ? 3 : undefined,
          jump,
        }}
      />
    </QueryClientProvider>
  );
  try {
    const ui = render(panel());
    const button = ui.getByRole("button", { name: "Markdown preview", pressed: true });
    expect(ui.getByRole("heading", { name: "Notes" })).toBeTruthy();
    expect(ui.getByRole("table")).toBeTruthy();
    expect(ui.container.querySelector("strong")?.textContent).toBe("Hello");
    expect(ui.container.querySelector("script")).toBeNull();
    const wrap = ui.getByRole("button", {
      name: "Wrap lines",
      pressed: false,
    }) as HTMLButtonElement;
    expect(wrap.disabled).toBe(true);
    fireEvent.click(wrap);
    const copy = ui.getByRole("button", { name: "Copy all text" }) as HTMLButtonElement;
    expect(copy.closest("header")).toBe(button.closest("header"));
    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(copy);
    });
    expect(writeText).toHaveBeenCalledWith(text);
    expect(copy.disabled).toBe(true);
    expect(copy.getAttribute("aria-label")).toBe("Copied");
    expect(copy.querySelector("rect")).toBeNull();
    act(() => vi.advanceTimersByTime(2999));
    fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledOnce();
    expect(copy.disabled).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(copy.disabled).toBe(false);
    expect(copy.querySelector("rect")).toBeTruthy();
    vi.useRealTimers();
    fireEvent.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(wrap.disabled).toBe(false);
    expect(wrap.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(wrap);
    expect(ui.container.querySelector("pre code")?.textContent).toBe(text);
    expect(ui.container.querySelector("script")).toBeNull();
    fireEvent.click(button);
    expect(ui.getByRole("heading", { name: "Notes" })).toBeTruthy();
    expect(wrap.disabled).toBe(true);
    fireEvent.click(button);
    expect(wrap.disabled).toBe(false);
    expect(wrap.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    window.Range.prototype.getBoundingClientRect = () => new window.DOMRect(0, 52, 80, 16);
    ui.rerender(panel("first"));
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(ui.container.querySelector(".linked-file-line:not([hidden])")).toBeTruthy();
    fireEvent.click(button);
    expect(ui.getByRole("heading", { name: "Notes" })).toBeTruthy();
    ui.rerender(panel("second"));
    expect(button.getAttribute("aria-pressed")).toBe("false");
  } finally {
    vi.useRealTimers();
    cleanup();
    client.clear();
    vi.unstubAllGlobals();
    window.close();
  }
});
