import { fileURLToPath, pathToFileURL } from "node:url";
import { knowledgeLimits } from "./limits";
import type { Structure, Section } from "./structure";
import type { PDFDocumentProxy, TextContent } from "pdfjs-dist/types/src/display/api";
import { renderPage, scanPage, type PdfOptions } from "./pdf-ocr";
import { imageContent, readImageLimit } from "../tools/readers/image";
import { pageBlocks } from "./page-layout";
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

const withPdf = async <T>(
  path: string,
  signal: AbortSignal,
  consume: (pdf: PDFDocumentProxy) => Promise<T>,
  trace?: PdfOptions["trace"],
) => {
  trace?.pdfStep("open");
  const { getDocument, version } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  signal.throwIfAborted();
  trace?.pdf(undefined, undefined, version);
  const root = import.meta.resolve("pdfjs-dist/package.json");
  const task = getDocument({
    url: pathToFileURL(path),
    cMapUrl: fileURLToPath(new URL("cmaps/", root)),
    standardFontDataUrl: fileURLToPath(new URL("standard_fonts/", root)),
    wasmUrl: fileURLToPath(new URL("wasm/", root)),
    iccUrl: fileURLToPath(new URL("iccs/", root)),
    disableAutoFetch: true,
    disableStream: true,
    useWorkerFetch: false,
    verbosity: 0,
  });
  const abort = () => void task.destroy().catch(() => {});
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await consume(await task.promise);
  } finally {
    signal.removeEventListener("abort", abort);
    await task.destroy();
  }
};

export const renderPdfPage = (path: string, number: number, signal: AbortSignal) =>
  withPdf(path, signal, async (pdf) => {
    const page = await pdf.getPage(number);
    try {
      return await renderPage(
        pdf,
        page,
        async ({ canvas }) => {
          const encoder = canvas as unknown as {
            encode(format: "jpeg", quality: number): Promise<Buffer>;
          };
          for (const quality of [90, 75, 55]) {
            const data = await encoder.encode("jpeg", quality);
            signal.throwIfAborted();
            if (data.length <= readImageLimit) return imageContent("page.jpg", data);
          }
          throw new Error("PDF page exceeds the image size limit");
        },
        signal,
      );
    } finally {
      page.cleanup();
    }
  });

export const readPdf = (path: string, signal: AbortSignal, options: PdfOptions) =>
  withPdf(
    path,
    signal,
    async (pdf) => {
      if (options.trace) {
        options.trace.pdfStep("metadata");
        let encrypted: boolean | undefined;
        try {
          const { info } = await pdf.getMetadata();
          if (info && typeof info === "object" && "EncryptFilterName" in info)
            encrypted = info.EncryptFilterName !== null;
        } catch {
          /* Some documents have unreadable metadata. */
        }
        options.trace.pdf(pdf.numPages, encrypted);
      }
      const output = extractedText();
      const structure: Structure = { kind: "page", sections: [], blocks: [] };
      let hasContent = false;
      for (let number = 1; number <= pdf.numPages; number++) {
        signal.throwIfAborted();
        options.trace?.page(number);
        options.trace?.pdfStep("page");
        const page = await pdf.getPage(number);
        options.trace?.pdfStep("text");
        const reader = page.streamTextContent().getReader();
        const title = "Page " + number;
        structure.sections.push({ title, level: 1, line: output.nextLine(), page: number });
        output.append(title);
        const fragments: Parameters<typeof pageBlocks>[0] = [];
        const viewport = page.getViewport({ scale: 1 });
        let bytes = 0;
        try {
          for (;;) {
            signal.throwIfAborted();
            const { done, value } = await reader.read();
            if (done) break;
            for (const item of (value as TextContent).items) {
              if (!("str" in item)) continue;
              if (!item.str.replaceAll("�", "").trim()) {
                const previous = fragments.at(-1);
                if (previous && item.str.trim() === "" && item.str && !previous.text.endsWith(" "))
                  previous.text += " ";
                continue;
              }
              bytes += Buffer.byteLength(item.str);
              if (bytes > knowledgeLimits.documentBytes)
                throw new Error("knowledge_text_too_large");
              const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
              const height = item.height || Math.hypot(item.transform[2], item.transform[3]) || 1;
              fragments.push({
                text: item.str,
                rtl: item.dir === "rtl",
                bounds: { x: x!, y: y! - height, width: item.width, height },
              });
            }
          }
          const lines = fragments.length ? fragments : await scanPage(pdf, page, options, signal);
          if (!fragments.length) options.trace?.enter("parse");
          options.trace?.pdfStep("layout");
          for (const { lines: rows, ...geometry } of pageBlocks(lines)) {
            structure.blocks!.push({ line: output.nextLine(), ...geometry });
            for (const row of rows) output.append(row);
            hasContent = true;
          }
        } finally {
          await reader.cancel().catch(() => {});
          page.cleanup();
        }
      }
      options.trace?.page();
      options.trace?.pdfStep("bookmarks");
      structure.bookmarks = await bookmarks(pdf, structure.sections, signal);
      options.trace?.pdfStep();
      return { text: hasContent ? output.text() : "", structure };
    },
    options.trace,
  );
