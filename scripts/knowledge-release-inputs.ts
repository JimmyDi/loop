import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import ts from "typescript";
import { parse } from "yaml";

const workflow = ".github/workflows/knowledge-native.yml";
const catalog = "packages/coding-agent/src/core/knowledge/catalog.ts";

// Reuse the ordered include/exclude rules that triggered the workflow.
const config = parse(readFileSync(new URL("../" + workflow, import.meta.url), "utf8"));
const paths: string[] = config.on.push.paths;

export const isReleaseInput = (file: string): boolean => {
  if (file === workflow || file === "scripts/knowledge-release-inputs.ts") return false;
  let included = false;
  for (const rule of paths) {
    const exclude = rule.startsWith("!");
    if (posix.matchesGlob(file, exclude ? rule.slice(1) : rule)) included = !exclude;
  }
  return included;
};

// Ignore only the UI labels in components. Compare source without running code from old commits.
const catalogInputs = (source: string) => {
  const file = ts.createSourceFile(catalog, source, ts.ScriptTarget.Latest);
  let result = "";
  let offset = 0;
  const visit = (node: ts.Node) => {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(file) === "name" &&
      ts.isStringLiteral(node.initializer)
    ) {
      result += source.slice(offset, node.initializer.getStart(file));
      offset = node.initializer.end;
    }
    ts.forEachChild(node, visit);
  };
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (["components", "ocrComponents"].includes(decl.name.getText(file)) && decl.initializer)
        visit(decl.initializer);
    }
  }
  return result + source.slice(offset);
};

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });

export const shouldPublish = (env: NodeJS.ProcessEnv): boolean => {
  if (env.GITHUB_EVENT_NAME !== "push") return false;
  if (env.GITHUB_REF_TYPE === "tag") return !!env.GITHUB_REF_NAME?.startsWith("knowledge-v");
  if (env.GITHUB_REF_NAME !== "main") return false;
  const { BEFORE_SHA: before, AFTER_SHA: after } = env;
  if (!before || !after || ![before, after].every((sha) => /^[0-9a-f]{40}$/.test(sha))) {
    throw new Error("Missing knowledge push range");
  }
  const first = /^0+$/.test(before);
  const changed = first
    ? git("ls-tree", "--name-only", "-r", "-z", after)
    : git("diff", "--name-only", "--no-renames", "-z", before, after, "--");
  const inputs = changed.split("\0").filter(isReleaseInput);
  if (!inputs.length) return false;
  if (first || inputs.some((path) => path !== catalog)) return true;
  const previous = git("ls-tree", "--name-only", before, "--", catalog);
  if (!previous) return true;
  return (
    catalogInputs(git("show", before + ":" + catalog)) !==
    catalogInputs(git("show", after + ":" + catalog))
  );
};

if (import.meta.main) {
  if (!process.env.GITHUB_OUTPUT) throw new Error("Missing workflow output path");
  appendFileSync(process.env.GITHUB_OUTPUT, "should_publish=" + shouldPublish(process.env) + "\n");
}
