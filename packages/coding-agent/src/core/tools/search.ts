import { realpath, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import type { AgentTool } from "@loop/agent";

import { isWithin } from "../permissions/paths";
import { runSearch } from "./search-process";

const MAX_MATCHES = 100;
const MAX_QUERY_LENGTH = 4096;
const MAX_GLOB_LENGTH = 256;

const searchPath = async (cwd: string, path: string) => {
  const root = await realpath(cwd);
  const requested = resolve(root, path);
  if (isAbsolute(path) || !isWithin(requested, root))
    throw new Error("Search path must be relative to the workspace and stay within it");
  const target = await realpath(requested).catch(() => {
    throw new Error("Search path does not exist or cannot be resolved");
  });
  if (!isWithin(target, root)) throw new Error("Search path resolves outside the workspace");
  const info = await stat(target);
  if (!info.isDirectory() && !info.isFile()) throw new Error("Search requires a directory or file");
  return { root, target };
};

const resolveRipgrep = async (): Promise<string> => {
  try {
    return (await import("@vscode/ripgrep")).rgPath;
  } catch {
    throw new Error(
      "Packaged ripgrep is unavailable. Install Loop with optional dependencies enabled.",
    );
  }
};

export const createSearchTool = (cwd: string): AgentTool => ({
  name: "search",
  description:
    "Search workspace text for matching lines. Prefer this tool for repository text searches. Use a narrow relative path or a filename glob when known. Defaults to literal matching and respects repository ignores during directory traversal. Search returns relative paths and 1-based line numbers. Set regex to true for a ripgrep regular expression.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", minLength: 1, maxLength: MAX_QUERY_LENGTH },
      path: { type: "string", minLength: 1, description: "Workspace-relative file or directory" },
      glob: {
        type: "string",
        minLength: 1,
        maxLength: MAX_GLOB_LENGTH,
        description: "Filename pattern such as *.ts",
      },
      regex: { type: "boolean" },
      limit: { type: "integer", minimum: 1, maximum: MAX_MATCHES },
    },
    required: ["query"],
    additionalProperties: false,
  },
  async execute({ query, path = ".", glob, regex = false, limit = MAX_MATCHES }, signal) {
    signal.throwIfAborted();
    if (
      typeof query !== "string" ||
      !query.length ||
      query.length > MAX_QUERY_LENGTH ||
      query.includes("\0")
    )
      throw new Error("Search requires a nonempty text query within the length limit");
    if (typeof path !== "string" || !path.length || path.includes("\0"))
      throw new Error("Search path must be a workspace-relative file or directory");
    if (
      typeof regex !== "boolean" ||
      typeof limit !== "number" ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_MATCHES
    )
      throw new Error("Invalid search mode or result limit");
    const args = [
      "--no-config",
      "--no-follow",
      "--no-mmap",
      "--color=never",
      "--null",
      "--with-filename",
      "--line-number",
      "--no-heading",
      "--max-columns=400",
      "--max-columns-preview",
      "--max-filesize=4M",
    ];
    if (!regex) args.push("--fixed-strings");
    if (glob !== undefined) {
      if (
        typeof glob !== "string" ||
        !glob.length ||
        glob.length > MAX_GLOB_LENGTH ||
        /[:\0]/.test(glob)
      )
        throw new Error("Search glob must be a nonempty filename pattern without colons");
      // Ripgrep type filters keep directory ignore rules in effect.
      args.push("--type-add", "loopsearch:" + glob, "--type", "loopsearch");
    }
    const { root, target } = await searchPath(cwd, path);
    const executable = await resolveRipgrep();
    const result = await runSearch(
      executable,
      [...args, "--regexp=" + query, "--", target],
      root,
      limit,
      signal,
    );
    return [{ type: "text", text: JSON.stringify(result) }];
  },
});
