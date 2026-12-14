import type {
  ProjectChange,
  ProjectChangeDiff,
  ProjectChanges,
} from "../../shared/project-changes";
import { parseProjectNumstat } from "./project-change-status";
import { gitErrorCode, projectGit, projectGitPrefix, trackedDiffArgs } from "./project-git";

const hash = /^[a-f0-9]{40}([a-f0-9]{24})?$/;

export const listProjectCommits = async (cwd: string, signal: AbortSignal) => {
  if ((await projectGitPrefix(cwd, signal)).kind) return [];
  const raw = await projectGit(
    cwd,
    ["log", "--no-show-signature", "-30", "--format=%H%x00%aI%x00%s", "-z", "--", "."],
    signal,
  ).catch((error) => {
    if (gitErrorCode(error) === 128 && /does not have any commits yet/.test(String(error.stderr)))
      return "";
    throw error;
  });
  const fields = raw.split("\0");
  const commits = [];
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const [id, date, title] = fields.slice(index, index + 3);
    if (hash.test(id)) commits.push({ id, date, title });
  }
  return commits;
};

const historyArgs = async (cwd: string, scope: string, signal: AbortSignal) => {
  if (scope === "branch") {
    for (const reference of ["refs/remotes/origin/HEAD", "@{upstream}"]) {
      try {
        const base = (await projectGit(cwd, ["merge-base", "HEAD", reference], signal)).trim();
        if (hash.test(base)) return [...trackedDiffArgs, base, "HEAD"];
      } catch (error) {
        signal.throwIfAborted();
        if (![1, 128].includes(gitErrorCode(error) as number)) throw error;
      }
    }
    return;
  }
  if (!hash.test(scope)) return;
  const revision = await projectGit(
    cwd,
    ["rev-parse", "--verify", scope + "^{commit}"],
    signal,
  ).catch((error) => {
    signal.throwIfAborted();
    if (gitErrorCode(error) === 128) return "";
    throw error;
  });
  if (revision.trim() !== scope) return;
  return [
    "show",
    "--format=",
    "--no-show-signature",
    "--root",
    "--diff-merges=first-parent",
    ...trackedDiffArgs.slice(1),
    scope,
  ];
};

const listHistory = async (
  cwd: string,
  args: string[],
  signal: AbortSignal,
): Promise<ProjectChange[]> => {
  const [raw, counts] = await Promise.all([
    projectGit(cwd, [...args, "--name-status", "-z", "--", "."], signal),
    projectGit(cwd, [...args, "--numstat", "-z", "--", "."], signal).then(parseProjectNumstat),
  ]);
  const fields = raw.split("\0");
  const changes: ProjectChange[] = [];
  for (let index = 0; index < fields.length - 1; ) {
    const status = fields[index++][0];
    const renamed = status === "R" || status === "C";
    const previousPath = renamed ? fields[index++] : undefined;
    const path = fields[index++];
    if (!path) continue;
    changes.push({
      path,
      previousPath,
      status,
      layer: "committed",
      additions: null,
      deletions: null,
      ...counts.get(path),
    });
  }
  return changes;
};

export const listProjectHistory = async (
  cwd: string,
  scope: string,
  signal: AbortSignal,
): Promise<ProjectChanges> => {
  const repository = await projectGitPrefix(cwd, signal);
  if (repository.kind) return { kind: repository.kind };
  const args = await historyArgs(cwd, scope, signal);
  if (!args) return { kind: "history-unavailable" };
  try {
    return { kind: "ready", changes: await listHistory(cwd, args, signal) };
  } catch (error) {
    if (gitErrorCode(error) === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return { kind: "too-large" };
    throw error;
  }
};

export const readProjectHistoryDiff = async (
  cwd: string,
  scope: string,
  path: string,
  signal: AbortSignal,
): Promise<ProjectChangeDiff> => {
  const args = await historyArgs(cwd, scope, signal);
  if (!args) return { kind: "unavailable" };
  try {
    const entry = (await listHistory(cwd, args, signal)).find((change) => change.path === path);
    if (!entry) return { kind: "unavailable" };
    const paths = entry.previousPath ? [entry.previousPath, path] : [path];
    const text = await projectGit(cwd, [...args, "--patch", "--", ...paths], signal, 256 * 1024);
    return /^Binary files .* differ$/m.test(text) ? { kind: "binary" } : { kind: "text", text };
  } catch (error) {
    if (gitErrorCode(error) === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return { kind: "too-large" };
    throw error;
  }
};
