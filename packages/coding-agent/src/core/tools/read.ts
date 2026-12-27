import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import type { AgentTool } from "@loop/agent";

import { PermissionPolicy } from "../permissions/policy";
import { resolveToCwd } from "./path-utils";
import { readDocx } from "./readers/docx";
import { readBoundedFile } from "./readers/file-bytes";
import { imageContent, imageMimeType, readImageLimit } from "./readers/image";
import { readZipEntry, withZip, zipEntryKind, zipTextLimit } from "./readers/zip";
import { truncate } from "./truncate";

const builtinRead = Symbol("Loop read tool");

export const isBuiltinReadTool = (tool: AgentTool): boolean => builtinRead in tool;

export function createReadTool(cwd: string, policy = new PermissionPolicy(cwd)): AgentTool {
  const tool: AgentTool = {
    name: "read",
    description:
      "Read text, an image (PNG/JPEG/WebP/GIF), a Word DOCX document, or a ZIP archive. DOCX returns body text, tables and embedded image names. ZIP lists entries. Set entry to the exact ZIP member name to read text or an image, or to an embedded DOCX image name. Images return visual content. Offset is 1-based; use offset/limit to page through text or listings.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        entry: {
          type: "string",
          minLength: 1,
          description: "Exact member name in a ZIP or embedded image name in a DOCX",
        },
        offset: { type: "integer", minimum: 1 },
        limit: { type: "integer", minimum: 1 },
      },
      required: ["path"],
    },
    async execute(args, signal) {
      signal.throwIfAborted();

      const requested = resolveToCwd(String(args.path), cwd);
      const path = await policy.checkRead(requested);
      const extension = extname(requested).toLowerCase();
      const entry = args.entry === undefined ? undefined : String(args.entry);
      if (extension === ".doc")
        throw new Error("Legacy Word .doc is unsupported; convert it to .docx");
      if (entry !== undefined && extension !== ".zip" && extension !== ".docx")
        throw new Error("entry requires a ZIP archive or a Word DOCX document");
      if (
        extension === ".docx" &&
        entry !== undefined &&
        (!entry.startsWith("word/media/") || !imageMimeType(entry))
      )
        throw new Error("entry for DOCX must name a supported embedded image under word/media/");
      if (imageMimeType(requested)) {
        return [imageContent(requested, await readBoundedFile(path, readImageLimit, signal))];
      }

      let text: string;
      if (entry !== undefined) {
        const image = imageMimeType(entry);
        const bytes = await withZip(path, signal, (entries, zip) =>
          readZipEntry(zip, entries, entry, image ? readImageLimit : zipTextLimit, signal),
        );
        if (image) return [imageContent(entry, bytes)];
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          throw new Error("ZIP entry must be UTF-8 text or a supported image");
        }
      } else if (extension === ".zip") {
        text = await withZip(path, signal, (entries) =>
          entries
            .map(
              (item) =>
                zipEntryKind(item) +
                "\t" +
                item.uncompressedSize +
                " bytes\t" +
                JSON.stringify(item.fileName),
            )
            .join("\n"),
        );
      } else {
        text = extension === ".docx" ? await readDocx(path, signal) : await readFile(path, "utf8");
      }

      signal.throwIfAborted();

      if (text.includes("\0"))
        throw new Error(
          "Unsupported binary content. read supports text, PNG/JPEG/WebP/GIF, DOCX and ZIP.",
        );

      const lines = text.split("\n");
      const offset = Number(args.offset ?? 1) - 1;

      if (offset >= lines.length) throw new Error("Offset is beyond end of file");

      const selected = lines
        .slice(offset, args.limit === undefined ? undefined : offset + Number(args.limit))
        .join("\n");
      const output = truncate(selected);
      const note = output !== selected ? "\n[Output truncated; use offset/limit to continue.]" : "";

      return [{ type: "text", text: output + note }];
    },
  };
  return Object.assign(tool, { [builtinRead]: true });
}
