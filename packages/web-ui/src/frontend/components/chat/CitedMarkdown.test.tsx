import { setImmediate } from "node:timers/promises";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { expect, test, vi } from "vitest";
import "../../i18n/setup";
import { MessageImageContext } from "../../lib/message-image-context";
import { usePanelTabsStore } from "../../state/panel-tabs-store";
import type { Message } from "../../../shared/protocol";
import { AssistantContent } from "./AssistantContent";
import { LinkedFilePanel } from "./LinkedFilePanel";

test("task citations open the exact source line and reuse the panel for another jump", async () => {
  const { window } = new JSDOM();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  window.HTMLElement.prototype.scrollTo = vi.fn();
  const measured: string[] = [];
  window.Range.prototype.getBoundingClientRect = function () {
    measured.push(this.toString());
    return new window.DOMRect(0, 52, 80, 16);
  };
  const fetch = vi.fn(async () =>
    Response.json({
      kind: "text",
      text: "first\nsecond\nthird\nfour\nfive\nsix\nseven\neight\nnine",
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const { act, render, cleanup, fireEvent, waitFor } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  const sources = [
    { id: "pdf", name: "book.pdf", originalPdf: true, pageStarts: [1, 4, 7], lines: 9 },
    { id: "one", name: "通知.md" },
    { id: "two", name: "notes 2.txt" },
    { id: "word", name: "guide.docx" },
    { id: "three", name: "same" },
    { id: "four", name: "same" },
  ];
  client.setQueryData(["task-sources", "task"], sources);
  try {
    const text = [
      "[source](#cite/knowledge/pdf/line/2/3) [source](#cite/knowledge/pdf/line/5/5) [source](#cite/knowledge/pdf/line/3/5) [source](#cite/knowledge/pdf/line/8/8) [source](#cite/knowledge/pdf/line/8/8)",
      "Separate claim [source](#cite/knowledge/pdf/line/1/2/8/9)",
      "[source](#cite/knowledge/two/line/1/1)[source](#cite/knowledge/two/line/1/1)",
      "参考 [source](#cite/knowledge/one/line/3/3) and [source](#cite/knowledge/one/line/2/2).",
      "[old name](#cite/knowledge/word/paragraph/6/7) and [source](#cite/knowledge/word/paragraph/4/5)",
      "[source](#cite/knowledge/word/paragraph/7/7) and [source](#cite/knowledge/word/paragraph/9/9)",
      "[source](#cite/knowledge/word/paragraph/2/3) [source](#cite/knowledge/four/line/1/1)",
      "[unknown](#cite/knowledge/other/line/1/3) [reversed](#cite/knowledge/one/line/3/2)",
      "[bad](#cite/knowledge/one/page/1/3) [zero](#cite/knowledge/one/line/0/1)",
      "[fraction](#cite/knowledge/one/line/1/1.5) [unsafe](#cite/knowledge/one/line/1/9007199254740992)",
      "\x60通知.md#L3\x60 and \x60guide.docx\x60 第 4–5 段",
      "~~~",
      "[source](#cite/knowledge/one/line/1/2)",
      "~~~",
    ].join("\n");
    const ui = render(
      <QueryClientProvider client={client}>
        <MessageImageContext value="task">
          <AssistantContent
            message={
              {
                role: "assistant",
                content: [{ type: "text", text }],
                stopReason: "stop",
              } as Extract<Message, { role: "assistant" }>
            }
            tools={{}}
          />
        </MessageImageContext>
      </QueryClientProvider>,
    );
    // Let React.lazy load CitedMarkdown before timing the DOM update.
    await vi.dynamicImportSettled();
    await waitFor(() =>
      expect(ui.container.querySelectorAll(".knowledge-citation")).toHaveLength(11),
    );
    expect(
      ui.getByRole("button", { name: "book.pdf P1, P3 · Lines 1-2, Lines 8-9" }).textContent,
    ).toBe("book.pdf · P1, P3");
    const pages = ui.getByRole("button", { name: "book.pdf P1–3 · Lines 2-5, Line 8" });
    expect(pages.textContent).toBe("book.pdf · P1–3");
    expect(pages.dataset.citation).toBe("#cite/knowledge/pdf/line/2/5/8/8");
    expect(ui.getAllByRole("button", { name: "notes 2.txt Line 1" })).toHaveLength(1);
    expect(ui.container.textContent).toContain("第 4–5 段");
    expect(ui.container.querySelector("a[href^='#cite/']")).toBeNull();
    expect(ui.container.querySelector("a[data-session-file]")).toBeNull();
    const chip = ui.getByRole("button", { name: "guide.docx Lines 6-7" });
    expect(chip.textContent).toBe("guide.docx");
    expect(chip.hasAttribute("title")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.mouseOver(chip.querySelector("span")!);
    const tip = await ui.findByRole("tooltip");
    expect(chip.getAttribute("aria-describedby")).toBe(tip.id);
    expect(tip.textContent).toContain("guide.docx Lines 6-7");
    await waitFor(() => expect(tip.querySelector("mark")?.textContent?.trim()).toBe("six\nseven"));
    expect(tip.textContent).toContain("five");
    expect(tip.textContent).toContain("eight");
    fireEvent.mouseOut(chip);
    expect(ui.queryByRole("tooltip")).toBeNull();
    expect(chip.hasAttribute("aria-describedby")).toBe(false);
    const next = ui.getByRole("button", { name: "guide.docx Line 9" });
    // Flush the delayed render and its Escape listener before sending the key event.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fireEvent.focus(next);
      expect(ui.queryByRole("tooltip")).toBeNull();
      act(() => {
        vi.advanceTimersByTime(180);
      });
    } finally {
      vi.useRealTimers();
    }
    const single = ui.getByRole("tooltip");
    expect(single.querySelector("header span")?.textContent).toBe("Line 9");
    expect(single.querySelector("mark")?.textContent).toBe("nine");
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(ui.queryByRole("tooltip")).toBeNull();
    const lineChip = ui.getByRole("button", { name: "通知.md Line 3" });
    expect(lineChip.textContent).toBe("通知.md");
    fireEvent.mouseOver(lineChip);
    await ui.findByRole("tooltip");
    fireEvent.click(lineChip);
    expect(ui.queryByRole("tooltip")).toBeNull();
    const panel = () => usePanelTabsStore.getState().panels.task!;
    const content = panel().tabs[0]!.content;
    expect(panel().open).toBe(true);
    if (content.kind !== "linked-file") throw new Error("Expected linked file");
    expect(content).toMatchObject({ line: 3, knowledge: true, link: "one" });
    const view = render(
      <QueryClientProvider client={client}>
        <LinkedFilePanel sessionId="task" visible content={content} />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(view.container.querySelector(".linked-file-line:not([hidden])")).toBeTruthy(),
    );
    expect(fetch).toHaveBeenCalledWith(
      "/api/sessions/task/knowledge",
      expect.objectContaining({ body: JSON.stringify({ action: "open", id: "one" }) }),
    );
    fireEvent.click(ui.getByRole("button", { name: "通知.md Line 2" }));
    expect(panel().tabs).toHaveLength(1);
    expect(panel().tabs[0]?.content).toMatchObject({
      line: 2,
      jump: expect.not.stringMatching(content.jump!),
    });
    for (const [label, line, endLine] of [
      ["Lines 6-7", 6, 7],
      ["Lines 4-5", 4, 5],
      ["Line 7", 7, 7],
      ["Line 9", 9, 9],
      ["Lines 2-3", 2, 3],
    ] as const) {
      fireEvent.click(ui.getByRole("button", { name: "guide.docx " + label }));
      expect(panel().tabs).toHaveLength(2);
      const word = panel().tabs[1]?.content;
      expect(word).toMatchObject({ link: "word", line, endLine });
      if (line === 6 && word?.kind === "linked-file") {
        view.rerender(
          <QueryClientProvider client={client}>
            <LinkedFilePanel sessionId="task" visible content={word} />
          </QueryClientProvider>,
        );
        await waitFor(() => expect(measured).toContain("six\nseven"));
      }
    }
    fireEvent.click(ui.getByRole("button", { name: "same Line 1" }));
    expect(panel().tabs[2]?.content).toMatchObject({ link: "four", line: 1, endLine: 1 });
    fireEvent.click(pages);
    const pdf = panel().tabs[3]?.content;
    if (pdf?.kind !== "linked-file") throw new Error("Expected PDF");
    expect(pdf.evidence).toMatchObject([
      { line: 2, endLine: 5 },
      { line: 8, endLine: 8 },
    ]);
    expect(pdf.pdfRange).toEqual({ first: 1, last: 2 });
    view.rerender(
      <QueryClientProvider client={client}>
        <LinkedFilePanel sessionId="task" visible content={pdf} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(view.container.querySelector("pre")).toBeTruthy());
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: "AA==", mimeType: "image/jpeg" }));
    fireEvent.click(view.getByRole("button", { name: "Original page" }));
    expect(await view.findByRole("img", { name: "Page 1" })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/sessions/task/knowledge",
        expect.objectContaining({ body: JSON.stringify({ action: "page", id: "pdf", page: 2 }) }),
      ),
    );
    fireEvent.click(view.getByRole("button", { name: "Extracted text" }));
    await waitFor(() => expect(view.container.querySelector("pre")).toBeTruthy());
    fireEvent.change(view.getByRole("combobox", { name: "Cited passage" }), {
      target: { value: "1" },
    });
    await waitFor(() => expect(measured).toContain("eight"));
    fireEvent.click(view.getByRole("button", { name: "Original page" }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        "/api/sessions/task/knowledge",
        expect.objectContaining({ body: JSON.stringify({ action: "page", id: "pdf", page: 3 }) }),
      ),
    );
    fireEvent.mouseOver(pages);
    const preview = await ui.findByRole("tooltip");
    await waitFor(() => expect(preview.querySelectorAll("mark")).toHaveLength(2));
    expect(preview.textContent).not.toContain("six");
  } finally {
    cleanup();
    client.clear();
    usePanelTabsStore.setState({ panels: {} });
    await setImmediate();
    vi.unstubAllGlobals();
    window.close();
  }
});
