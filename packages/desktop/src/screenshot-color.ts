import { inflateSync } from "node:zlib";

export type VisualColorFilter = {
  rgb: readonly [number, number, number];
  tolerance: number;
  minX?: number;
  maxX?: number;
  minY?: number;
  maxY?: number;
};

export type VisualColorInspection = {
  colorPoint?: { x: number; y: number } | null;
  pointMatches?: boolean;
  region?: [number, number, number[]] | null;
};

type DecodedPng = {
  width: number;
  height: number;
  channels: 3 | 4;
  pixels: Uint8Array;
};

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
};

/** Decodes 8-bit non-interlaced RGB/RGBA PNG images produced by Chromium screenshots. */
export const decodePng = (png: Buffer): DecodedPng => {
  if (png.length < 33 || !png.subarray(0, 8).equals(PNG_SIGNATURE))
    throw new Error("Invalid PNG screenshot data");
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];

  while (offset + 12 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > png.length) throw new Error("Truncated PNG screenshot data");
    if (type === "IHDR") {
      width = png.readUInt32BE(dataStart);
      height = png.readUInt32BE(dataStart + 4);
      bitDepth = png[dataStart + 8]!;
      colorType = png[dataStart + 9]!;
      interlace = png[dataStart + 12]!;
    } else if (type === "IDAT") {
      idatChunks.push(png.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0)
    throw new Error("Unsupported PNG screenshot format");
  const channels = colorType === 2 ? 3 : colorType === 6 ? 4 : undefined;
  if (!channels) throw new Error("Unsupported PNG color type");

  const inflated = inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const expectedLength = (stride + 1) * height;
  if (inflated.length < expectedLength) throw new Error("Corrupted PNG pixel stream");

  const pixels = new Uint8Array(height * stride);
  for (let row = 0; row < height; row++) {
    const filter = inflated[row * (stride + 1)]!;
    const srcStart = row * (stride + 1) + 1;
    const dstStart = row * stride;
    const prevStart = dstStart - stride;
    for (let i = 0; i < stride; i++) {
      const raw = inflated[srcStart + i]!;
      const left = i >= channels ? pixels[dstStart + i - channels]! : 0;
      const up = row > 0 ? pixels[prevStart + i]! : 0;
      const upLeft = row > 0 && i >= channels ? pixels[prevStart + i - channels]! : 0;
      let value: number;
      if (filter === 0) value = raw;
      else if (filter === 1) value = (raw + left) & 0xff;
      else if (filter === 2) value = (raw + up) & 0xff;
      else if (filter === 3) value = (raw + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) value = (raw + paeth(left, up, upLeft)) & 0xff;
      else throw new Error("Unsupported PNG row filter");
      pixels[dstStart + i] = value;
    }
  }

  return { width, height, channels, pixels };
};

const sampleRegion = (decoded: DecodedPng, x: number, y: number): [number, number, number[]] => {
  const { width, height, channels, pixels } = decoded;
  const samples: number[] = [];
  const rowStart = Math.max(0, y - 24);
  const rowEnd = Math.min(height - 1, y + 24);
  const colStart = Math.max(0, x - 48);
  const colEnd = Math.min(width - 1, x + 48);
  for (let row = rowStart; row <= rowEnd; row += 2) {
    for (let col = colStart; col <= colEnd; col += 2) {
      const idx = (row * width + col) * channels;
      samples.push(pixels[idx]!, pixels[idx + 1]!, pixels[idx + 2]!);
    }
  }
  return [width, height, samples];
};

/** Inspects a PNG screenshot for a matching color span or verifies a click target color/region. */
export const inspectPngColor = (
  png: Buffer,
  color: VisualColorFilter,
  point?: { x: number; y: number },
): VisualColorInspection => {
  const decoded = decodePng(png);
  const { width, height, channels, pixels } = decoded;
  const minX = color.minX ?? 0;
  const maxX = color.maxX ?? 1;
  const minY = color.minY ?? 0;
  const maxY = color.maxY ?? 1;
  const [targetR, targetG, targetB] = color.rgb;
  const { tolerance } = color;

  const matches = (x: number, y: number): boolean => {
    if (x < 0 || x >= width || y < 0 || y >= height) return false;
    const idx = (y * width + x) * channels;
    return (
      Math.abs(pixels[idx]! - targetR) <= tolerance &&
      Math.abs(pixels[idx + 1]! - targetG) <= tolerance &&
      Math.abs(pixels[idx + 2]! - targetB) <= tolerance
    );
  };

  if (point) {
    const valid = point.x >= minX && point.x < maxX && point.y >= minY && point.y < maxY;
    const px = Math.floor(point.x * width);
    const py = Math.floor(point.y * height);
    const pointMatches = valid && matches(px, py);
    return {
      pointMatches,
      region: pointMatches ? sampleRegion(decoded, px, py) : null,
    };
  }

  const step = 4;
  const left = Math.max(0, Math.floor(minX * width));
  const right = Math.min(width, Math.ceil(maxX * width));
  const top = Math.max(step, Math.floor(minY * height));
  const bottom = Math.min(height - step, Math.ceil(maxY * height));
  let best: { x: number; y: number; point: { x: number; y: number } } | undefined;
  let bestSpan = step * 3;
  for (let y = top; y < bottom; y += step) {
    let start = left;
    for (let x = left; x <= right; x += step) {
      if (x < right && matches(x, y) && matches(x, y - step) && matches(x, y + step)) {
        continue;
      }
      const span = x - start;
      if (span > bestSpan) {
        const center = start + Math.floor(span / (2 * step)) * step;
        bestSpan = span;
        best = {
          x: center,
          y,
          point: { x: (center + 0.5) / width, y: (y + 0.5) / height },
        };
      }
      start = x + step;
    }
  }

  if (!best) return { colorPoint: null };
  return {
    colorPoint: best.point,
    region: sampleRegion(decoded, best.x, best.y),
  };
};
