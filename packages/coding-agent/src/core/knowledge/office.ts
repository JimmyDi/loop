import { posix } from "node:path";
import { SaxesParser, type SaxesTagNS } from "saxes";
import { withZip, zipChunks } from "../tools/readers/zip";
import { extractedText } from "./import-text";
import type { Structure } from "./structure";
import { knowledgeLimits } from "./limits";

type Handlers = {
  open?: (tag: SaxesTagNS) => void;
  close?: (name: string) => void;
  text?: (value: string) => void;
};
type Parse = (part: string, handlers: Handlers) => Promise<void>;

const readStrings = async (parse: Parse, part: string) => {
  const strings: string[] = [];
  let value = "";
  let active = false;
  let size = 0;
  await parse(part, {
    open: ({ local }) => {
      if (local === "t") active = true;
    },
    text: (text) => {
      if (active) value += text;
    },
    close: (name) => {
      if (name === "t") active = false;
      if (name !== "si") return;
      size += Buffer.byteLength(value) + 1;
      if (size > knowledgeLimits.documentBytes) throw new Error("knowledge_text_too_large");
      strings.push(value);
      value = "";
    },
  });
  return strings;
};

const sheetContents = (strings: string[], append: (line: string) => void): Handlers => {
  let cell: { ref: string; type: string; value: string; formula: string } | undefined;
  let field: "value" | "formula" | undefined;
  return {
    open: ({ local, attributes }) => {
      if (local === "c")
        cell = {
          ref: attributes.r?.value ?? "",
          type: attributes.t?.value ?? "",
          value: "",
          formula: "",
        };
      if (local === "v" || local === "t") field = "value";
      if (local === "f") field = "formula";
    },
    text: (text) => {
      if (cell && field) cell[field] += text;
    },
    close: (name) => {
      if (["v", "t", "f"].includes(name)) field = undefined;
      if (name !== "c" || !cell) return;
      let { value, type, ref, formula } = cell;
      cell = undefined;
      if (type === "s" && value) {
        const shared = strings[Number(value)];
        if (shared === undefined) throw new Error("Missing shared string");
        value = shared;
      }
      if (type === "b" && value) value = value === "1" ? "TRUE" : "FALSE";
      if (!value && formula) value = "=" + formula;
      if (value.trim()) append(ref ? ref + ": " + value : value);
    },
  };
};

const slideContents = (append: (line: string) => void): Handlers => {
  let active = false;
  let line = "";
  return {
    open: ({ local }) => {
      if (local === "t") active = true;
    },
    text: (text) => {
      if (active) line += text;
    },
    close: (name) => {
      if (name === "t") active = false;
      if (name === "p" || name === "br") {
        if (line.trim()) append(line);
        line = "";
      }
    },
  };
};

export const readOffice = (path: string, extension: string, signal: AbortSignal) =>
  withZip(path, signal, async (entries, zip) => {
    let remaining = knowledgeLimits.uploadBytes;
    const parse: Parse = async (part, handlers) => {
      const parser = new SaxesParser({ xmlns: true });
      parser.on("doctype", () => {
        throw new Error("Unsupported office document type");
      });
      if (handlers.open) parser.on("opentag", handlers.open);
      parser.on("closetag", (tag) => handlers.close?.(tag.local));
      if (handlers.text) {
        parser.on("text", handlers.text);
        parser.on("cdata", handlers.text);
      }
      const decoder = new TextDecoder("utf-8", { fatal: true });
      for await (const chunk of zipChunks(zip, entries, part, remaining, signal)) {
        remaining -= chunk.length;
        parser.write(decoder.decode(chunk, { stream: true }));
      }
      parser.write(decoder.decode()).close();
    };
    const workbook = extension === ".xlsx";
    const directory = workbook ? "xl" : "ppt";
    const main = workbook ? "workbook.xml" : "presentation.xml";
    const links = new Map<string, string>();
    let shared: string | undefined;
    await parse(directory + "/_rels/" + main + ".rels", {
      open: ({ local, attributes }) => {
        if (local !== "Relationship" || attributes.TargetMode?.value === "External") return;
        const target = posix.resolve("/" + directory, attributes.Target.value).slice(1);
        if (attributes.Type?.value.endsWith("/sharedStrings")) shared = target;
        links.set(attributes.Id.value, target);
      },
    });
    const parts: { path: string; label: string }[] = [];
    await parse(directory + "/" + main, {
      open: ({ local, attributes }) => {
        if (local !== (workbook ? "sheet" : "sldId")) return;
        const id = Object.values(attributes).find(
          (attr) => attr.local === "id" && attr.prefix,
        )?.value;
        const path = id && links.get(id);
        if (!path) throw new Error("Missing office document part");
        parts.push({
          path,
          label: workbook ? "Sheet: " + attributes.name.value : "Slide " + (parts.length + 1),
        });
      },
    });
    const output = extractedText();
    const structure: Structure = { kind: workbook ? "sheet" : "slide", sections: [] };
    const strings = workbook && shared ? await readStrings(parse, shared) : [];
    let hasContent = false;
    for (const [index, part] of parts.entries()) {
      const section = {
        title: workbook ? part.label.slice(7) : part.label,
        level: 1,
        line: output.nextLine(),
        page: workbook ? undefined : index + 1,
      };
      structure.sections.push(section);
      output.append(part.label);
      let first = true;
      const append = (line: string) => {
        if (!workbook && first) section.title = line.slice(0, knowledgeLimits.nameCharacters);
        first = false;
        hasContent = true;
        output.append(line);
      };
      await parse(part.path, workbook ? sheetContents(strings, append) : slideContents(append));
    }
    return { text: hasContent ? output.text() : "", structure };
  });
