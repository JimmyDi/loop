import { safeCodes } from "./codes.ts";

export type ExceptionInfo = {
  name: string;
  code?: string;
  message: string;
  stack: string[];
  parent?: number;
};

const names = new Set([
  "Error",
  "RangeError",
  "TypeError",
  "SyntaxError",
  "AggregateError",
  "ReferenceError",
  "DOMException",
]);
const messages = new Map([
  ["ENOSPC", "No space left on device"],
  ["EACCES", "Permission denied"],
  ["ENOENT", "File or directory not found"],
  ["ENOMEM", "Cannot allocate memory"],
  ["ECONNRESET", "Connection reset"],
  ["ENOTFOUND", "Host lookup failed"],
  ["InvalidPDFException", "Invalid PDF structure."],
  ["PasswordException", "PDF password required"],
  ["knowledge_inference_failed", "Invalid inference output"],
  ["invalid_embeddings", "Invalid embeddings"],
  ["voice_engine_integrity_failed", "Voice engine integrity check failed"],
  ["voice_resource_asset_unavailable", "Voice resource asset unavailable"],
]);
const phrases = new Set([
  ...messages.values(),
  "fetch failed",
  "terminated",
  "Invalid document name",
  "Invalid document content",
  "Invalid passage count",
  "Unknown library document",
  "Library changed during indexing",
  "Missing office document part",
  "Missing shared string",
  "Unsupported office document type",
  "Invalid array length",
  "Maximum call stack size exceeded",
  "Invalid page request.",
  "No password given",
  "Incorrect Password",
  "The PDF file is empty, i.e. its size is zero bytes.",
  "Malformed UTF-8 data",
  "Database is locked",
  "Database disk image is malformed",
  "Unexpected end of JSON input",
  "Invalid typed array length",
  "Cannot read properties of undefined",
  "Cannot read properties of null",
]);
const knownCode = (value: unknown): value is string =>
  typeof value === "string" && safeCodes.includes(value);
const safeMessage = (value: unknown, code?: string) => {
  if (typeof value === "string") {
    if (phrases.has(value)) return value;
    const prefix = value.slice(0, 128).toLowerCase();
    for (const phrase of phrases) {
      const key = phrase.toLowerCase();
      if (prefix === key || prefix.startsWith(key + ":") || prefix.startsWith(key + " ("))
        return phrase;
    }
  }
  return code ? (messages.get(code) ?? code) : "[redacted]";
};

// Keep only fixed module labels and source positions. Never retain arbitrary file or function names.
const modules = new Set([
  "pdf.ts",
  "pdf-ocr.ts",
  "pdf.mjs",
  "pdf.worker.mjs",
  "pdf.js",
  "import-file.ts",
  "import-text.ts",
  "library.ts",
  "knowledge-upload.ts",
  "embedding-jobs.ts",
  "model-runtime.ts",
  "download-request.ts",
  "download-manifest.ts",
  "download-timing.ts",
  "load-release-manifest.ts",
  "engine-resolution.ts",
  "download-timeout.ts",
  "download.ts",
  "install.ts",
  "install-package.ts",
  "install-resources.ts",
  "probe.ts",
  "runtime-install.ts",
  "voice-routes.ts",
  "backend.js",
  "index.js",
  "main.js",
  "node",
  "bundle",
  "external",
]);
const frame = (line: unknown) => {
  if (typeof line !== "string") return [];
  const position = /:([0-9]{1,9}):([0-9]{1,7})\)?$/.exec(line);
  if (!position) return [];
  const location = line.slice(0, position.index);
  const file = location.split(/[\\/( ]/).at(-1)!;
  const source = modules.has(file)
    ? file
    : location.includes("node:")
      ? "node"
      : /[-.][a-z0-9_-]{8}\.m?js$/i.test(file)
        ? "bundle"
        : "external";
  return [source + ":" + position[1] + ":" + position[2]];
};

export const sanitizeException = (entry: ExceptionInfo, index: number): ExceptionInfo => {
  const code = knownCode(entry?.code) ? entry.code : undefined;
  return {
    name: names.has(entry?.name) || knownCode(entry?.name) ? entry.name : "Error",
    code,
    message: safeMessage(entry?.message, code),
    stack: Array.isArray(entry?.stack) ? entry.stack.slice(0, 12).flatMap(frame) : [],
    parent:
      typeof entry?.parent === "number" &&
      Number.isSafeInteger(entry.parent) &&
      entry.parent >= 0 &&
      entry.parent < index
        ? entry.parent
        : undefined,
  };
};

const read = (value: object, key: string): unknown => {
  try {
    return Reflect.get(value, key);
  } catch {
    return undefined;
  }
};

export const exceptions = (error: unknown) => {
  const result: ExceptionInfo[] = [];
  const seen = new Set<unknown>();
  const pending: { error: unknown; parent?: number }[] = [{ error }];
  while (pending.length) {
    const { error: current, parent } = pending.pop()!;
    const object = typeof current === "object" && current !== null ? current : undefined;
    if (object && seen.has(object)) continue;
    if (object) seen.add(object);
    const value = (key: string) => (object ? read(object, key) : undefined);
    const message = object ? value("message") : current;
    const name = value("name");
    const code =
      [value("code"), name, message].find(knownCode) ??
      (message === "Invalid inference output"
        ? "knowledge_inference_failed"
        : message === "Invalid embeddings"
          ? "invalid_embeddings"
          : undefined);
    const stack = value("stack");
    const index = result.length;
    result.push(
      sanitizeException(
        {
          parent,
          name: typeof name === "string" ? name : "Error",
          code,
          message: typeof message === "string" ? message : "",
          stack:
            typeof stack === "string"
              ? stack.split("\n", 32).filter((line) => /^\s+at /.test(line))
              : [],
        },
        index,
      ),
    );
    const children = value("errors");
    if (Array.isArray(children)) {
      for (const key of Object.keys(children).reverse()) {
        if (!/^[0-9]+$/.test(key)) continue;
        const child = read(children, key);
        if (child !== undefined) pending.push({ error: child, parent: index });
      }
    }
    const cause = value("cause");
    if (cause !== undefined) pending.push({ error: cause, parent: index });
  }
  return result;
};
