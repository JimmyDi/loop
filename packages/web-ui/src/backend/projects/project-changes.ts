import type {
  ProjectChangeDiff,
  ProjectChangeLayer,
  ProjectChanges,
} from "../../shared/project-changes";
import { parseProjectNumstat, parseProjectStatus } from "./project-change-status";
import { openProjectFile } from "./project-files";
import { gitErrorCode, projectGit, projectGitPrefix, trackedDiffArgs } from "./project-git";

const previewLimit = 256 * 1024;
const readUntracked = async (cwd: string, path: string): Promise<ProjectChangeDiff> => {
  try {
    const { file, size } = await openProjectFile(cwd, path);
    try {
      if (size > BigInt(previewLimit)) return { kind: "too-large" };
      const bytes = Buffer.alloc(Number(size));
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, offset));
      return text.includes("\0") ? { kind: "binary" } : { kind: "text", text };
    } finally {
      await file.close();
    }
  } catch (error) {
    return { kind: error instanceof TypeError ? "binary" : "unavailable" };
  }
};

const fileLines = (text: string) => (text ? text.replace(/\n$/, "").split("\n") : []);
const readStatus = async (cwd: string, prefix: string, signal: AbortSignal) =>
  parseProjectStatus(
    await projectGit(
      cwd,
      [
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=all",
        "--find-renames",
        "--ignore-submodules=dirty",
        "--",
        ".",
      ],
      signal,
    ),
    prefix,
  );

export const listProjectChanges = async (
  cwd: string,
  signal: AbortSignal,
): Promise<ProjectChanges> => {
  const repository = await projectGitPrefix(cwd, signal);
  if (repository.kind) return { kind: repository.kind };
  try {
    const [changes, staged, unstaged] = await Promise.all([
      readStatus(cwd, repository.prefix, signal),
      projectGit(cwd, [...trackedDiffArgs, "--cached", "--numstat", "-z", "--", "."], signal),
      projectGit(cwd, [...trackedDiffArgs, "--numstat", "-z", "--", "."], signal),
    ]);
    const stats = { staged: parseProjectNumstat(staged), unstaged: parseProjectNumstat(unstaged) };
    // Bound concurrent reads while counting new text files.
    for (let index = 0; index < changes.length; index += 16) {
      signal.throwIfAborted();
      await Promise.all(
        changes.slice(index, index + 16).map(async (change) => {
          if (change.layer === "staged" || change.layer === "unstaged") {
            Object.assign(change, stats[change.layer].get(change.path));
            return;
          }
          if (change.layer !== "untracked") return;
          const added = await readUntracked(cwd, change.path);
          if (added.kind === "text") {
            change.additions = fileLines(added.text).length;
            change.deletions = 0;
          }
        }),
      );
    }
    return { kind: "ready", changes };
  } catch (error) {
    signal.throwIfAborted();
    if (gitErrorCode(error) === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return { kind: "too-large" };
    throw error;
  }
};

export const readProjectChangeDiff = async (
  cwd: string,
  path: string,
  layer: ProjectChangeLayer,
  signal: AbortSignal,
): Promise<ProjectChangeDiff> => {
  const repository = await projectGitPrefix(cwd, signal);
  if (repository.kind) return { kind: "unavailable" };
  try {
    const change = (await readStatus(cwd, repository.prefix, signal)).find(
      (entry) => entry.path === path && entry.layer === layer,
    );
    if (!change) return { kind: "unavailable" };
    if (layer === "untracked") {
      const added = await readUntracked(cwd, path);
      if (added.kind !== "text") return added;
      const lines = fileLines(added.text);
      return {
        kind: "text",
        text: lines.length
          ? ["@@ -0,0 +1," + lines.length + " @@", ...lines.map((line) => "+" + line)].join("\n")
          : "",
      };
    }
    const paths = change.previousPath ? [change.previousPath, path] : [path];
    const text = await projectGit(
      cwd,
      [...trackedDiffArgs, ...(layer === "staged" ? ["--cached"] : []), "--patch", "--", ...paths],
      signal,
      previewLimit,
    );
    if (/^Binary files .* differ$/m.test(text)) return { kind: "binary" };
    return { kind: "text", text };
  } catch (error) {
    signal.throwIfAborted();
    if (gitErrorCode(error) === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return { kind: "too-large" };
    throw error;
  }
};
