import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { contentFindings, scanArtifacts } from "./sensitive-data/content.ts";
import {
  changedFiles,
  commit,
  deletedText,
  git,
  gitText,
  pushRevisions,
  root,
} from "./sensitive-data/git.ts";
import { addedCategories, highRiskPath, publicCommitEmail } from "./sensitive-data/rules.ts";
import { scanSecrets } from "./sensitive-data/secrets.ts";

const scanCommits = (revisions: string[], findings: Set<string>) => {
  const history = gitText("rev-list", "--parents", ...revisions, "--").trim();
  if (!history) return;
  if (
    scanSecrets(["git", "--log-opts=--root --diff-merges=first-parent " + revisions.join(" "), "."])
  ) {
    findings.add("Gitleaks credential match in outgoing history");
  }
  if (scanSecrets(["stdin"], gitText("log", "--format=%B", ...revisions, "--"))) {
    findings.add("Gitleaks credential match in outgoing commit messages");
  }
  if (!findings.size) {
    const removed = deletedText(
      gitText(
        "log",
        "--format=",
        "--patch",
        "--unified=0",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--diff-merges=first-parent",
        ...revisions,
        "--",
      ),
    );
    if (removed.trim() && scanSecrets(["stdin"], removed)) {
      console.error(
        "Gitleaks matched removed content. Review existing target history and recover credentials separately.",
      );
    }
  }
  for (const row of history.split("\n")) {
    const [oid, parent] = row.split(" ");
    const [author, committer, message] = gitText(
      "show",
      "-s",
      "--format=%ae%x00%ce%x00%B",
      oid,
      "--",
    ).split("\0");
    const record = (category: string) => findings.add(category + " in commit " + oid.slice(0, 12));
    if (!publicCommitEmail(author)) record("Non-public Author email");
    if (!publicCommitEmail(committer)) record("Non-public Committer email");
    for (const category of addedCategories(message, "")) record(category);
    for (const file of changedFiles(oid, parent)) {
      if (highRiskPath(file.path)) record("High-risk tracked path");
      for (const category of addedCategories(file.path, "")) record(category);
      if (!file.regular) {
        record("Non-regular change requires review");
        continue;
      }
      const size = Number(gitText("cat-file", "-s", file.after));
      const baseline = file.before && !/^0+$/.test(file.before) ? file.before : undefined;
      const beforeSize = baseline ? Number(gitText("cat-file", "-s", baseline)) : 0;
      if (Math.max(size, beforeSize) > 32 << 20) {
        record("Oversized file requires review");
        continue;
      }
      const old = baseline ? git("cat-file", "blob", baseline) : undefined;
      for (const category of contentFindings(file.path, git("cat-file", "blob", file.after), old)) {
        record(category);
      }
    }
  }
};

const main = () => {
  const [mode, first, second, extra] = process.argv.slice(2);
  const findings = new Set<string>();
  if (mode === "--range" && first && second && extra === undefined) {
    scanCommits([commit(first) + ".." + commit(second)], findings);
  } else if (mode === "--pre-push" && first && second === undefined) {
    for (const revisions of pushRevisions(readFileSync(0, "utf8"), first)) {
      scanCommits(revisions, findings);
    }
  } else if (mode === "--artifacts" && first && second === undefined) {
    const directory = realpathSync(resolve(root, first));
    const path = relative(realpathSync(root), directory);
    if (
      !path ||
      isAbsolute(path) ||
      path.split(/[\\/]/)[0] === ".." ||
      !lstatSync(directory).isDirectory()
    ) {
      throw new Error("Select a generated directory inside the repository.");
    }
    for (const category of scanArtifacts(directory)) findings.add(category);
    if (scanSecrets(["dir", path])) findings.add("Gitleaks credential match in generated files");
  } else {
    throw new Error(
      "Usage: pnpm check:sensitive --range <base SHA> <head SHA> or --artifacts <directory>.",
    );
  }
  if (findings.size) {
    console.error("Sensitive-data check blocked:");
    for (const finding of findings) console.error(finding);
    process.exitCode = 1;
  }
};

try {
  main();
} catch (error) {
  // Avoid propagating diagnostics from filesystem operations that may contain private paths.
  const message =
    error instanceof Error && !("code" in error)
      ? error.message
      : "Could not inspect selected data.";
  console.error(message);
  process.exitCode = 1;
}
