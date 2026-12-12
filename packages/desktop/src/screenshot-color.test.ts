import { deflateSync } from "node:zlib";
import { expect, test } from "vitest";

import { inspectPngColor } from "./screenshot-color";

const crc32 = (buf: Buffer) => {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crcBuf]);
};

const encodeRgbPng = (
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number],
) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * (width * 3 + 1);
    rows[rowOffset] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y);
      const px = rowOffset + 1 + x * 3;
      rows[px] = r;
      rows[px + 1] = g;
      rows[px + 2] = b;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

test("inspectPngColor locates a matching button span and verifies region samples", () => {
  const png = encodeRgbPng(160, 120, (x, y) =>
    x >= 100 && x <= 144 && y >= 88 && y <= 112 ? [255, 36, 66] : [245, 245, 245],
  );
  const found = inspectPngColor(png, { rgb: [255, 36, 66], tolerance: 12, minY: 0.7 });
  expect(found.colorPoint).toBeTruthy();
  expect(found.colorPoint!.x).toBeGreaterThan(0.6);
  expect(found.colorPoint!.y).toBeGreaterThan(0.7);
  expect(found.region?.[0]).toBe(160);
  expect(found.region?.[1]).toBe(120);

  const verified = inspectPngColor(
    png,
    { rgb: [255, 36, 66], tolerance: 12, minY: 0.7 },
    found.colorPoint!,
  );
  expect(verified.pointMatches).toBe(true);
  expect(verified.region).toEqual(found.region);

  const wrong = inspectPngColor(
    png,
    { rgb: [255, 36, 66], tolerance: 12, minY: 0.7 },
    { x: 0.1, y: 0.8 },
  );
  expect(wrong.pointMatches).toBe(false);
  expect(wrong.region).toBeNull();
});

test("inspectPngColor respects minX/maxX/maxY bounds to isolate a left-side button from wider red bars", () => {
  const png = encodeRgbPng(200, 120, (x, y) => {
    const leftButton = x >= 24 && x <= 68 && y >= 92 && y <= 112;
    const rightBanner = x >= 100 && x <= 190 && y >= 92 && y <= 112;
    return leftButton || rightBanner ? [255, 36, 66] : [255, 255, 255];
  });
  const scoped = inspectPngColor(png, {
    rgb: [255, 36, 66],
    tolerance: 12,
    minX: 0.1,
    maxX: 0.45,
    minY: 0.75,
    maxY: 1,
  });
  expect(scoped.colorPoint).toBeTruthy();
  expect(scoped.colorPoint!.x).toBeGreaterThan(0.1);
  expect(scoped.colorPoint!.x).toBeLessThan(0.45);

  const outsideBounds = inspectPngColor(
    png,
    { rgb: [255, 36, 66], tolerance: 12, minX: 0.1, maxX: 0.45, minY: 0.75 },
    { x: 0.7, y: 0.85 },
  );
  expect(outsideBounds.pointMatches).toBe(false);
});
