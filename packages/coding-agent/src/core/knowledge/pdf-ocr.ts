import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/types/src/display/api";
import type { DiagnosticTrace } from "../diagnostics/trace";
import { pdfLines } from "./ocr-layout";
import { recognizePage } from "../model-runtime";

export type PdfProgress = (page: number, total: number) => void;
export type PdfOptions = { agentDir: string; trace?: DiagnosticTrace; onProgress?: PdfProgress };

// Keep the longest side near the detector input while preserving higher resolution for line crops.
const detectorStride = 32;
const maxCropRequests = 8;
const maxSide = 2560;
const pixelsPerPoint = 200 / 72;
type Surface = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };
type CanvasFactory = {
  create(width: number, height: number): Surface;
  destroy(surface: Surface): void;
};

export const renderPage = async <T>(
  pdf: PDFDocumentProxy,
  page: PDFPageProxy,
  consume: (surface: Surface, factory: CanvasFactory, width: number, height: number) => Promise<T>,
  signal: AbortSignal,
) => {
  signal.throwIfAborted();
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(pixelsPerPoint, maxSide / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const width = Math.ceil(viewport.width),
    height = Math.ceil(viewport.height);
  if (
    !Number.isSafeInteger(width * height) ||
    width < 1 ||
    height < 1 ||
    width > maxSide + 1 ||
    height > maxSide + 1
  )
    throw new Error("invalid_document");
  const factory = pdf.canvasFactory as CanvasFactory;
  const surface = factory.create(width, height);
  try {
    const render = page.render({
      canvas: surface.canvas,
      canvasContext: surface.context,
      viewport,
      background: "white",
    });
    const cancel = () => render.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await render.promise;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
    signal.throwIfAborted();
    return await consume(surface, factory, width, height);
  } finally {
    factory.destroy(surface);
  }
};

export const scanPage = async (
  pdf: PDFDocumentProxy,
  page: PDFPageProxy,
  options: PdfOptions,
  signal: AbortSignal,
) => {
  try {
    options.trace?.pdfStep("render");
    return await renderPage(
      pdf,
      page,
      async (surface, factory, width, height) => {
        const rgba = surface.context.getImageData(0, 0, width, height).data;
        // Empty pages need neither model installation nor inference.
        let ink = false;
        for (let i = 0; i < rgba.length; i += 4) {
          if (rgba[i]! < 245 || rgba[i + 1]! < 245 || rgba[i + 2]! < 245) {
            ink = true;
            break;
          }
        }
        if (!ink) return [];
        options.trace?.pdfStep("recognize");
        options.trace?.enter("ocr");
        options.onProgress?.(page.pageNumber, pdf.numPages);
        const lines = await recognizePage(options.agentDir, { width, height, rgba }, signal);
        // Limit extra inference to one page of pixels and a small number of requests.
        let budget = width * height;
        let attempts = 0;
        return await pdfLines(lines, async (bounds, size) => {
          signal.throwIfAborted();
          const pad = Math.ceil(bounds.height / 2);
          const x = Math.max(0, bounds.x - pad);
          const y = Math.max(0, bounds.y - pad);
          const w = Math.min(width, bounds.x + bounds.width + pad) - x;
          const h = Math.min(height, bounds.y + bounds.height + pad) - y;
          // Align the padded line with the detector's 32-pixel input grid.
          const scale = size === "native" ? 1 : detectorStride / bounds.height;
          const cropWidth = Math.ceil(w * scale);
          const cropHeight = size === "native" ? h : Math.round(h * scale);
          const cost = cropWidth * cropHeight;
          if (
            attempts >= maxCropRequests ||
            cost > budget ||
            cropWidth > maxSide ||
            (size === "normalized" && cropWidth === w && cropHeight === h)
          )
            return [];
          attempts++;
          budget -= cost;
          let resized: Surface | undefined;
          try {
            if (size === "normalized") {
              resized = factory.create(cropWidth, cropHeight);
              resized.context.drawImage(surface.canvas, x, y, w, h, 0, 0, cropWidth, cropHeight);
            }
            const crop = resized
              ? resized.context.getImageData(0, 0, cropWidth, cropHeight)
              : surface.context.getImageData(x, y, w, h);
            return await recognizePage(
              options.agentDir,
              { width: cropWidth, height: cropHeight, rgba: crop.data },
              signal,
            );
          } catch {
            signal.throwIfAborted();
            return [];
          } finally {
            if (resized) factory.destroy(resized);
          }
        });
      },
      signal,
    );
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && error.message === "knowledge_ocr_required") throw error;
    throw new Error("knowledge_ocr_failed", { cause: error });
  }
};
