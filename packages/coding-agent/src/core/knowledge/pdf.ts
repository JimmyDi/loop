import { fileURLToPath, pathToFileURL } from "node:url";
import { knowledgeLimits } from "./limits";
import type { Structure, Section } from "./structure";
import type { PDFDocumentProxy, TextContent } from "pdfjs-dist/types/src/display/api";
import { extractedText } from "./import-text";

const bookmarks = async (pdf: PDFDocumentProxy, pages: Section[], signal: AbortSignal) => {
  const result: Section[] = [];
  const outline = await pdf.getOutline().catch(() => null);
  const pending = (outline ?? []).map((item) => ({ item, level: 1 })).reverse();
  while (pending.length) {
    signal.throwIfAborted();
    const { item, level } = pending.pop()!;
    const entry: Section = { title: item.title.slice(0, knowledgeLimits.nameCharacters), level };
    const dest =
      typeof item.dest === "string"
        ? await pdf.getDestination(item.dest).catch(() => null)
        : item.dest;
    const ref = dest?.[0];
    const index =
      typeof ref === "number" ? ref : ref ? await pdf.getPageIndex(ref).catch(() => -1) : -1;
    if (pages[index]) {
      entry.page = index + 1;
      entry.line = pages[index].line;
    }
    result.push(entry);
    for (let i = item.items.length - 1; i >= 0; i--)
      pending.push({ item: item.items[i], level: level + 1 });
  }
  return result;
};

export const readPdf = async (path: string, signal: AbortSignal) => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  signal.throwIfAborted();
  const root = import.meta.resolve("pdfjs-dist/package.json");
  const task = getDocument({
    url: pathToFileURL(path),
    cMapUrl: fileURLToPath(new URL("cmaps/", root)),
    standardFontDataUrl: fileURLToPath(new URL("standard_fonts/", root)),
    disableAutoFetch: true,
    disableStream: true,
    useWorkerFetch: false,
    verbosity: 0,
  });
  const abort = () => void task.destroy().catch(() => {});
  signal.addEventListener("abort", abort, { once: true });
  const output = extractedText();
  try {
    const pdf = await task.promise;
    const structure: Structure = { kind: "page", sections: [] };
    let hasContent = false;
    for (let number = 1; number <= pdf.numPages; number++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(number);
      const reader = page.streamTextContent().getReader();
      const title = "Page " + number;
      structure.sections.push({ title, level: 1, line: output.nextLine(), page: number });
      output.append(title);
      let line = "";
      const flush = () => {
        if (line.trim()) {
          hasContent = true;
          output.append(line.trim());
        }
        line = "";
      };
      try {
        for (;;) {
          signal.throwIfAborted();
          const { done, value } = await reader.read();
          if (done) break;
          for (const item of (value as TextContent).items) {
            if (!("str" in item)) continue;
            line += item.str;
            if (item.hasEOL || line.length >= 8192) flush();
          }
        }
        flush();
      } finally {
        await reader.cancel().catch(() => {});
        page.cleanup();
      }
    }
    structure.bookmarks = await bookmarks(pdf, structure.sections, signal);
    return { text: hasContent ? output.text() : "", structure };
  } finally {
    signal.removeEventListener("abort", abort);
    await task.destroy();
  }
};
