import { installedDirectory, type Installation } from "./catalog";
import { Inference, engineFor } from "./engine";
import { installed } from "./inference";

export type OcrPage = { width: number; height: number; rgba: Uint8Array | Uint8ClampedArray };
export type OcrLine = {
  text: string;
  confidence: number;
  bounds: { x: number; y: number; width: number; height: number };
};

const validLine = (line: OcrLine, page: OcrPage) => {
  if (
    !line?.bounds ||
    typeof line.text !== "string" ||
    !Number.isFinite(line.confidence) ||
    line.confidence < 0 ||
    line.confidence > 1
  )
    return false;
  const { x, y, width, height } = line.bounds;
  return (
    [x, y, width, height].every(Number.isSafeInteger) &&
    x >= 0 &&
    y >= 0 &&
    width > 0 &&
    height > 0 &&
    x + width <= page.width &&
    y + height <= page.height
  );
};

const recognize = async (
  engine: Inference,
  page: OcrPage,
  signal: AbortSignal,
): Promise<OcrLine[]> => {
  signal.throwIfAborted();
  const { width, height, rgba } = page;
  if (
    ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 16384) ||
    width * height > 16_777_216 ||
    rgba.byteLength !== width * height * 4
  )
    throw new Error("knowledge_invalid_page");
  const data = await engine.request(
    { width, height },
    signal,
    new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
  );
  if (!Array.isArray(data) || data.some((line) => !validLine(line, page)))
    throw new Error("knowledge_invalid_ocr_output");
  return data;
};

export const recognizePage = async (agentDir: string, page: OcrPage, signal: AbortSignal) => {
  const directory = installedDirectory(agentDir, "ocr");
  const assets = installed(directory, "ocr");
  if (!assets) throw new Error("knowledge_ocr_required");
  return recognize(engineFor(directory, assets, "ocr"), page, signal);
};

export const verifyOcr = async (directory: string, assets: Installation, signal: AbortSignal) => {
  const engine = new Inference(directory, assets, "ocr");
  try {
    await recognize(
      engine,
      { width: 64, height: 64, rgba: new Uint8Array(64 * 64 * 4).fill(255) },
      signal,
    );
  } finally {
    engine.close(true);
  }
};
