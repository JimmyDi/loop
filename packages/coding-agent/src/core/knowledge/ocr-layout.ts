import type { OcrLine } from "./ocr";

// Confidence gates extra inference only. It never determines the replacement.
const retryBelowConfidence = 0.9;

type Bounds = OcrLine["bounds"];
type Reread = (bounds: Bounds, size: "native" | "normalized") => Promise<OcrLine[]>;

// Only the model can identify the mark. Geometry selects a region to recheck.
const withTrailingMark = (line: OcrLine, next?: OcrLine): Bounds | undefined => {
  if (!next || next.confidence >= line.confidence || Array.from(next.text.trim()).length !== 1)
    return;
  const box = line.bounds;
  const { x, y, width, height } = next.bounds;
  const gap = x - box.x - box.width;
  if (
    gap < 0 ||
    gap > box.height / 2 ||
    y < box.y ||
    y + height > box.y + box.height ||
    Math.max(width, height) > box.height / 2
  )
    return;
  return { ...box, width: x + width - box.x };
};

const compact = (text: string) => text.replaceAll(/\s/gu, "");

const joinedText = async (line: OcrLine, bounds: Bounds, reread: Reread) => {
  const [candidate, extra] = await reread(bounds, "normalized");
  if (!candidate || extra || candidate.confidence <= line.confidence) return;
  const mark = candidate.text.trimEnd().match(/\p{P}$/u)?.[0];
  if (mark && compact(candidate.text) === compact(line.text) + mark)
    return line.text.trimEnd() + mark;
};

// Match by Unicode letters and numbers because the detector may split a line
// differently on a crop. Keep all spacing and punctuation from the first pass.
const symbols = (text: string) => [...text.matchAll(/[\p{L}\p{N}]/gu)];
const correction = (line: OcrLine, original: ReturnType<typeof symbols>, reading: OcrLine[]) => {
  const candidate = reading.flatMap(({ text, confidence }) =>
    symbols(text).map(([symbol]) => ({ symbol, confidence })),
  );
  if (candidate.length !== original.length) return;
  let result: string | undefined;
  for (const [i, match] of original.entries()) {
    const { symbol, confidence } = candidate[i]!;
    if (symbol === match[0]) continue;
    // Reject changes to multiple characters or readings without a confidence gain.
    if (result || confidence <= line.confidence) return;
    result =
      line.text.slice(0, match.index) + symbol + line.text.slice(match.index + match[0].length);
  }
  return result;
};

const refine = async (line: OcrLine, reread: Reread) => {
  if (line.confidence >= retryBelowConfidence) return line.text;
  const original = symbols(line.text);
  if (original.length < 2) return line.text;
  const candidate = correction(line, original, await reread(line.bounds, "native"));
  if (!candidate) return line.text;
  const confirmed = correction(line, original, await reread(line.bounds, "normalized"));
  return candidate === confirmed ? candidate : line.text;
};

export const pdfLines = async (lines: OcrLine[], reread: Reread) => {
  const result: OcrLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const bounds = withTrailingMark(line, lines[i + 1]);
    if (bounds) {
      const text = await joinedText(line, bounds, reread);
      if (text) {
        result.push({ ...line, text, bounds });
        i++;
        continue;
      }
    }
    result.push({ ...line, text: await refine(line, reread) });
  }
  return result;
};
