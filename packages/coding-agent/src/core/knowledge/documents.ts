import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { isWithin } from "../permissions/paths";
import { readDocx } from "../tools/readers/docx";

const supported =
  /[.](md|mdx|txt|json|docx|[cm]?[jt]sx?|py|rs|go|java|c|cpp|h|css|html|sql|rb|sh|yaml|yml)$/i;

export const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

export const scan = async (
  root: string,
  source: string,
  signal: AbortSignal,
  excluded?: string,
) => {
  const target = resolve(root, source);
  if (
    !source.trim() ||
    isAbsolute(source) ||
    !isWithin(target, root) ||
    (excluded && isWithin(target, excluded)) ||
    relative(root, target)
      .split(sep)
      .some((p) => p.startsWith(".") || p === "node_modules")
  )
    throw new Error("Invalid project source");
  const info = await stat(target).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (!info) return [];
  if ((await realpath(target)) !== target || !(info.isDirectory() || info.isFile()))
    throw new Error("Invalid project source");
  const { rgPath } = await import("@vscode/ripgrep");
  const files = info.isFile()
    ? [target]
    : (
        await promisify(execFile)(
          rgPath,
          [
            "--files",
            "--no-config",
            "--no-follow",
            "--null",
            "--glob",
            "!node_modules/",
            "--",
            target,
          ],
          {
            cwd: root,
            signal,
            env: { SystemRoot: process.env.SystemRoot },
            maxBuffer: 4 * 1024 * 1024,
          },
        ).catch((error) => {
          if (error.code === 1) return { stdout: "" };
          throw error;
        })
      ).stdout.split("\0");
  const paths = files.filter(
    (path) => supported.test(path) && (!excluded || !isWithin(path, excluded)),
  );
  if (paths.length > 500) throw new Error("Too many files");
  return paths;
};

export const documentSource = async (root: string, path: string, signal: AbortSignal) => {
  const info = await stat(path);
  if (
    !info.isFile() ||
    info.size > 4 * 1024 * 1024 ||
    !isWithin(path, root) ||
    (await realpath(path)) !== path
  )
    throw new Error("Invalid document or size");
  const bytes = await readFile(path, { signal });
  const word = extname(path).toLowerCase() === ".docx";
  return {
    path: relative(root, path).split(sep).join("/"),
    hash: digest(bytes),
    unit: word ? "paragraph" : "line",
    parse: async () => {
      if (word) return readDocx(path, signal);
      if (bytes.includes(0)) throw new Error("Binary document");
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    },
  };
};

export const splitDocument = (text: string) => {
  const parts = [];
  let offset = 0,
    line = 1;
  while (offset < text.length) {
    let end = Math.min(offset + 1600, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf("\n", end - 1);
      if (boundary > offset + 800) end = boundary + 1;
    }
    if (end < text.length && text.charCodeAt(end) >= 0xdc00 && text.charCodeAt(end) <= 0xdfff)
      end--;
    const body = text.slice(offset, end);
    if (body.trim())
      parts.push({ body, line, last: line + (body.trimEnd().match(/\n/g)?.length ?? 0) });
    if (end === text.length) break;
    let next = end - 120;
    if (text.charCodeAt(next) >= 0xdc00 && text.charCodeAt(next) <= 0xdfff) next--;
    line += text.slice(offset, next).match(/\n/g)?.length ?? 0;
    offset = next;
  }
  return parts;
};

const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
export const tokens = (text: string) =>
  Array.from(segmenter.segment(text), (part) =>
    part.isWordLike ? part.segment.replaceAll("_", " ") : "",
  )
    .join(" ")
    .match(/[\p{L}\p{N}]+/gu) ?? [];
