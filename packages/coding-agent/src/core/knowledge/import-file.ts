import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { readDocx } from "../tools/readers/docx";
import { knowledgeLimits } from "./limits";
import { readOffice } from "./office";
import type { Structure } from "./structure";
import type { PdfOptions } from "./pdf-ocr";
import { readPdf } from "./pdf";

type Bytes = AsyncIterable<Uint8Array> | Iterable<Uint8Array>;

async function* bounded(
  bytes: Bytes,
  limit: number,
  signal: AbortSignal,
  trace?: PdfOptions["trace"],
) {
  let size = 0;
  for await (const chunk of bytes) {
    signal.throwIfAborted();
    size += chunk.byteLength;
    trace?.size(size);
    if (size > limit)
      throw new Error(
        limit === knowledgeLimits.uploadBytes
          ? "knowledge_upload_too_large"
          : "knowledge_text_too_large",
      );
    yield chunk;
  }
}

export const extractUpload = async (
  file: string,
  name: string,
  bytes: Bytes,
  signal: AbortSignal,
  options: PdfOptions,
  retainPdf?: (path: string) => void,
): Promise<{ text: string; unit: string; structure?: Structure }> => {
  signal.throwIfAborted();
  const extension = extname(name).toLowerCase();
  if (![".pdf", ".docx", ".xlsx", ".pptx"].includes(extension)) {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const parts: string[] = [];
    for await (const chunk of bounded(
      bytes,
      knowledgeLimits.documentBytes,
      signal,
      options.trace,
    )) {
      options.trace?.enter("parse", false);
      parts.push(decoder.decode(chunk, { stream: true }));
      options.trace?.enter("upload", false);
    }
    options.trace?.enter("parse");
    parts.push(decoder.decode());
    return { text: parts.join(""), unit: "line" };
  }
  const directory = dirname(file);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = await mkdtemp(join(directory, "import-"));
  try {
    const path = join(temp, "source" + extension);
    await pipeline(
      bounded(bytes, knowledgeLimits.uploadBytes, signal, options.trace),
      createWriteStream(path, { mode: 0o600 }),
      { signal },
    );
    options.trace?.enter("parse");
    if (extension === ".docx") {
      const text = await readDocx(path, signal, knowledgeLimits.documentBytes * 2);
      if (Buffer.byteLength(text) > knowledgeLimits.documentBytes)
        throw new Error("knowledge_text_too_large");
      if (!text.trim()) throw new Error("knowledge_no_text");
      return { text, unit: "paragraph" };
    }
    const { text, structure } =
      extension === ".pdf"
        ? await readPdf(path, signal, options)
        : await readOffice(path, extension, signal);
    if (!text.trim()) throw new Error("knowledge_no_text");
    signal.throwIfAborted();
    if (extension === ".pdf" && retainPdf) {
      retainPdf(path);
      structure.originalPdf = true;
    }
    return { text, unit: "line", structure };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
};
