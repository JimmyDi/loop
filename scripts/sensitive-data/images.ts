const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const png = (bytes: Buffer): boolean => {
  let metadata = false;
  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const size = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const end = offset + size + 12;
    if (end > bytes.length) break;
    if (type === "IEND" && size === 0 && end === bytes.length) return metadata;
    metadata ||= ["eXIf", "iTXt", "tEXt", "zTXt"].includes(type);
    offset = end;
  }
  throw new Error("Unverifiable PNG");
};

const webp = (bytes: Buffer): boolean => {
  if (bytes.length < 20 || bytes.readUInt32LE(4) + 8 !== bytes.length) {
    throw new Error("Unverifiable WebP");
  }
  let metadata = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString("ascii", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    offset += size + (size % 2) + 8;
    metadata ||= type === "EXIF" || type === "XMP ";
  }
  if (offset !== bytes.length) throw new Error("Unverifiable WebP");
  return metadata;
};

const jpeg = (bytes: Buffer): boolean => {
  let offset = 2;
  let metadata = false;
  let inScan = false;
  while (offset < bytes.length) {
    if (inScan) offset = bytes.indexOf(0xff, offset);
    if (offset < 0 || bytes[offset++] !== 0xff) break;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (inScan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    if (marker === 0xd9 && offset === bytes.length) return metadata;
    if (offset + 2 > bytes.length) break;
    const size = bytes.readUInt16BE(offset);
    if (size < 2 || offset + size > bytes.length) break;
    metadata ||= marker === 0xe1 || marker === 0xed || marker === 0xfe;
    inScan = marker === 0xda;
    offset += size;
  }
  throw new Error("Unverifiable JPEG");
};

export const imageMetadata = (path: string, bytes: Buffer): boolean | undefined => {
  if (bytes.subarray(0, 8).equals(pngSignature)) return png(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg(bytes);
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    return webp(bytes);
  }
  if (/\.(?:png|webp|jpe?g)$/i.test(path)) throw new Error("Unverifiable image");
  return undefined;
};
