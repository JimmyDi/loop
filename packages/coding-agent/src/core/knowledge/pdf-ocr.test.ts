import { mkdtemp, rm, readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { DiagnosticStore } from "../diagnostics/store";
import { KnowledgeLibrary } from "./library";
import { recognizePage } from "../model-runtime";

vi.mock("../model-runtime", () => ({ knowledgeModel: () => undefined, recognizePage: vi.fn() }));

// One native page, a raster page and a blank page. Use an inline grayscale image.
async function* mixed() {
  const streams = [
    "BT /F1 14 Tf 10 75 Td (Native text) Tj ET",
    "q 100 0 0 100 0 0 cm BI /W 2 /H 2 /BPC 8 /CS /G /F /AHx ID 00FFFF00> EI Q",
    " ",
  ];
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>",
    ...streams.map(
      (_, i) =>
        "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 6 0 R >> >> /MediaBox [0 0 100 100] /Contents " +
        (7 + i) +
        " 0 R >>",
    ),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...streams.map((s) => "<< /Length " + s.length + " >>\nstream\n" + s + "\nendstream"),
  ];
  let data = "%PDF-1.4\n",
    table = "xref\n0 10\n0000000000 65535 f \n";
  objects.forEach((obj, i) => {
    table += String(data.length).padStart(10, "0") + " 00000 n \n";
    data += i + 1 + " 0 obj\n" + obj + "\nendobj\n";
  });
  yield Buffer.from(
    data + table + "trailer\n<< /Size 10 /Root 1 0 R >>\nstartxref\n" + data.length + "\n%%EOF",
  );
}

test("OCR processes only the raster page and retains the native text, physical pages and line offsets", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".ocr-"));
  const recognize = vi.mocked(recognizePage);
  try {
    const library = new KnowledgeLibrary(dir);
    const progress = vi.fn();
    const signal = new AbortController().signal;
    recognize.mockResolvedValueOnce([
      { text: "中文 example", confidence: 0.99, bounds: { x: 1, y: 1, width: 20, height: 10 } },
    ]);
    const id = await library.importFile("mixed.pdf", mixed(), signal, progress);
    expect(recognize).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledWith(2, 3);
    const page = recognize.mock.calls[0]![1];
    expect(page.rgba.byteLength).toBe(page.width * page.height * 4);
    expect(library.open(id)?.text).toBe("Page 1\nNative text\nPage 2\n中文 example\nPage 3");
  } finally {
    recognize.mockReset();
    await rm(dir, { recursive: true, force: true });
  }
});

test("missing OCR, inference failures and cancellation never commit a partial PDF", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".ocr-"));
  const recognize = vi.mocked(recognizePage);
  const store = new DiagnosticStore(dir);
  try {
    const library = new KnowledgeLibrary(dir);
    const controller = new AbortController();
    const run = () =>
      library.importFile(
        "mixed.pdf",
        mixed(),
        controller.signal,
        undefined,
        store.start({ type: "pdf" }),
      );
    recognize
      .mockRejectedValueOnce(new Error("knowledge_ocr_required"))
      .mockRejectedValueOnce(new Error("engine error"))
      .mockImplementationOnce(async () => {
        controller.abort();
        return [];
      });
    await expect(run()).rejects.toThrow("knowledge_ocr_required");
    expect(store.list()[0]).toMatchObject({
      stage: "ocr",
      pages: 3,
      encrypted: false,
      bytes: expect.any(Number),
      code: "knowledge_ocr_required",
    });
    await expect(run()).rejects.toThrow("knowledge_ocr_failed");
    expect(store.list()[0]).toMatchObject({
      stage: "ocr",
      pages: 3,
      encrypted: false,
      bytes: expect.any(Number),
      code: "knowledge_ocr_failed",
      page: 2,
      pdfStep: "recognize",
      pdfTimings: {
        open: expect.any(Number),
        text: expect.any(Number),
        render: expect.any(Number),
        recognize: expect.any(Number),
      },
    });
    await expect(run()).rejects.toMatchObject({ name: "AbortError" });
    expect(library.list()).toEqual([]);
    expect((await readdir(join(dir, "knowledge"))).some((n) => n.startsWith("import-"))).toBe(
      false,
    );
  } finally {
    await store.close();
    recognize.mockReset();
    await rm(dir, { recursive: true, force: true });
  }
});

test("captures parser version and open step even if the PDF cannot be opened", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".ocr-"));
  const store = new DiagnosticStore();
  try {
    const library = new KnowledgeLibrary(dir);
    const trace = store.start({ type: "pdf" });
    await expect(
      library.importFile(
        "sample.pdf",
        (async function* () {
          yield Buffer.from("invalid");
        })(),
        new AbortController().signal,
        undefined,
        trace,
      ),
    ).rejects.toThrow();
    expect(trace.summary()).toMatchObject({
      pdfStep: "open",
      parserVersion: expect.stringMatching(/^[0-9]+[.]/),
      pdfTimings: { open: expect.any(Number) },
    });
  } finally {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  }
});
