import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

import { Inference } from "./engine";
import * as inference from "./inference";
import { KnowledgeOcr } from "./resources";

const page = { width: 2, height: 2, rgba: new Uint8ClampedArray(16) };

test("OCR requires a separate installation and does not fetch models on recognition", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".ocr-"));
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  try {
    const ocr = new KnowledgeOcr(dir);
    expect(ocr.status()).toMatchObject({
      installed: false,
      components: [{ role: "detection" }, { role: "recognition" }],
    });
    await expect(ocr.recognize(page)).rejects.toThrow("knowledge_ocr_required");
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  }
});

test("OCR checks page dimensions, cancellation, binary frame boundaries and returned boxes", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".ocr-"));
  const installed = vi.spyOn(inference, "installed").mockReturnValue({
    version: "test",
    engine: { path: "engine", bytes: 1, sha256: "" },
    runtime: [],
  });
  const line = { text: "中文 A", confidence: 0.9, bounds: { x: 0, y: 0, width: 2, height: 1 } };
  const request = vi
    .spyOn(Inference.prototype, "request")
    .mockResolvedValueOnce([line])
    .mockResolvedValueOnce([{ ...line, bounds: { ...line.bounds, x: 1 } }]);
  const ocr = new KnowledgeOcr(dir);
  try {
    for (const width of [0, 1.5, 3, 16385])
      await expect(ocr.recognize({ ...page, width })).rejects.toThrow("knowledge_invalid_page");
    await expect(ocr.recognize(page, AbortSignal.abort())).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(request).not.toHaveBeenCalled();
    const rgba = new Uint8Array(20).fill(42).subarray(2, 18);
    expect(await ocr.recognize({ ...page, rgba })).toEqual([line]);
    expect(request).toHaveBeenCalledWith({ width: 2, height: 2 }, expect.any(AbortSignal), rgba);
    await expect(ocr.recognize(page)).rejects.toThrow("knowledge_invalid_ocr_output");
  } finally {
    installed.mockRestore();
    request.mockRestore();
    await ocr.uninstall();
    await rm(dir, { recursive: true, force: true });
  }
});
