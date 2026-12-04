import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../../", import.meta.url));
const gitEnv = { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" };
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

export const git = (...args: string[]): Buffer => {
  const result = spawnSync("git", args, { cwd: root, env: gitEnv, maxBuffer: 128 << 20 });
  if (result.status !== 0) throw new Error("Git could not read the selected objects.");
  return result.stdout;
};

export const gitText = (...args: string[]): string => git(...args).toString("utf8");

export const commit = (value: string): string => {
  if (!oid.test(value)) throw new Error("Expected a full commit object ID.");
  return gitText("rev-parse", "--verify", "--end-of-options", value + "^{commit}").trim();
};

export interface ChangedFile {
  path: string;
  before: string;
  after: string;
  regular: boolean;
}

export const changedFiles = (revision: string, parent?: string): ChangedFile[] => {
  const options = ["--raw", "--abbrev=64", "--no-renames", "-z"];
  const output = parent
    ? gitText("diff", ...options, parent, revision, "--")
    : gitText("diff-tree", "--root", "--no-commit-id", "-r", ...options, revision, "--");
  const fields = output.split("\0");
  const files: ChangedFile[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [beforeMode, afterMode, before, after] = fields[index].slice(1).split(" ");
    if (!oid.test(before) || !oid.test(after)) throw new Error("Unverifiable Git file change.");
    if (/^0+$/.test(after)) continue;
    files.push({
      path: fields[index + 1],
      before: beforeMode.startsWith("100") ? before : "",
      after,
      regular: afterMode.startsWith("100"),
    });
  }
  return files;
};

export const pushRevisions = (input: string, remote: string): string[][] => {
  if (!/^[\w./-]+$/.test(remote) || remote.startsWith("-") || remote.includes("..")) {
    throw new Error("Expected a configured remote name for pre-push scanning.");
  }
  const remoteBranches = gitText(
    "for-each-ref",
    "--format=%(objectname)",
    "refs/remotes/" + remote + "/",
  )
    .trim()
    .split("\n")
    .filter(Boolean);
  return input
    .trim()
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const [, head, , base] = line.split(" ");
      if (!oid.test(head) || !oid.test(base)) throw new Error("Invalid pre-push input.");
      if (/^0+$/.test(head)) return [];
      const end = commit(head);
      if (!/^0+$/.test(base)) return [[commit(base) + ".." + end]];
      return [[end, ...remoteBranches.map((branch) => "^" + branch)]];
    });
};

export const deletedText = (patch: string): string => {
  const removed: string[] = [];
  let inHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false;
    if (line.startsWith("@@ ")) inHunk = true;
    removed.push(inHunk && line.startsWith("-") ? line.slice(1) : "");
  }
  return removed.join("\n");
};
