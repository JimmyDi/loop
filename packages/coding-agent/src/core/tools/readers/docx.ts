import { SaxesParser } from "saxes";

import { imageMimeType } from "./image";
import { readZipEntry, withZip, zipEntryKind, zipTextLimit } from "./zip";

const wordNamespaces = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);

type Row = { cells: string[]; paragraphs?: string[] };

const documentLines = (xml: string, signal: AbortSignal) => {
  const lines: string[] = [];
  const rows: Row[] = [];
  let document = false;
  let hasBody = false;
  let body = false;
  let inText = false;
  let paragraph = "";
  let heading = "";
  const parser = new SaxesParser({ xmlns: true });
  parser.on("doctype", () => {
    throw new Error("DOCX document types are unsupported");
  });
  parser.on("opentag", (tag) => {
    if (!wordNamespaces.has(tag.uri)) return;
    if (tag.local === "document") document = true;
    if (tag.local === "body" && document) {
      body = true;
      hasBody = true;
    }
    if (!body) return;
    const row = rows.at(-1);
    switch (tag.local) {
      case "tr":
        rows.push({ cells: [] });
        break;
      case "tc":
        if (row) row.paragraphs = [];
        break;
      case "p":
        paragraph = "";
        heading = "";
        break;
      case "pStyle": {
        const style = Object.values(tag.attributes).find(
          (attr) => attr.uri === tag.uri && attr.local === "val",
        );
        const level = /^Heading([1-6])$/i.exec(style?.value ?? "")?.[1];
        if (level) heading = "#".repeat(Number(level)) + " ";
        break;
      }
      case "t":
        inText = true;
        break;
      case "tab":
        paragraph += "\t";
        break;
      case "br":
      case "cr":
        paragraph += "\n";
        break;
    }
  });
  const addText = (text: string) => {
    if (inText) paragraph += text;
  };
  parser.on("text", addText);
  parser.on("cdata", addText);
  parser.on("closetag", (tag) => {
    if (!body || !wordNamespaces.has(tag.uri)) return;
    const row = rows.at(-1);
    switch (tag.local) {
      case "t":
        inText = false;
        break;
      case "p":
        (row?.paragraphs ?? lines).push(paragraph ? heading + paragraph : "");
        break;
      case "tc":
        row?.cells.push(row.paragraphs?.join(" / ") ?? "");
        if (row) delete row.paragraphs;
        break;
      case "tr": {
        const finished = rows.pop();
        if (finished) (rows.at(-1)?.paragraphs ?? lines).push(finished.cells.join(" | "));
        break;
      }
      case "body":
        body = false;
        break;
    }
  });
  for (let offset = 0; offset < xml.length; offset += 64 * 1024) {
    signal.throwIfAborted();
    parser.write(xml.slice(offset, offset + 64 * 1024));
  }
  parser.close();
  if (!hasBody) throw new Error("Invalid Word document XML: missing document body");
  return lines;
};

export const readDocx = (path: string, signal: AbortSignal, limit = zipTextLimit) =>
  withZip(path, signal, async (entries, zip) => {
    const bytes = await readZipEntry(zip, entries, "word/document.xml", limit, signal);
    const lines = documentLines(new TextDecoder("utf-8", { fatal: true }).decode(bytes), signal);
    const media = entries.filter(
      (entry) =>
        entry.fileName.startsWith("word/media/") &&
        zipEntryKind(entry) === "file" &&
        imageMimeType(entry.fileName),
    );
    if (media.length)
      lines.push(
        "",
        "Embedded images (use read with entry):",
        ...media.map(({ fileName }) => JSON.stringify(fileName)),
      );
    return lines.join("\n");
  });
