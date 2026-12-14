import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { imageMetadata } from "./images.ts";
import { addedCategories, hasHomePath, highRiskPath } from "./rules.ts";

const decoder = new TextDecoder("utf-8", { fatal: true });

const text = (bytes: Buffer): string => {
  if (bytes.includes(0)) return "";
  try {
    return decoder.decode(bytes);
  } catch {
    return "";
  }
};

export const contentFindings = (path: string, bytes: Buffer, previous?: Buffer): string[] => {
  if (/^(?:docs\/assets|website\/public)\//.test(path)) {
    try {
      const metadata = imageMetadata(path, bytes);
      if (metadata !== undefined) return metadata ? ["Image carries metadata"] : [];
    } catch {
      return ["Unverifiable image"];
    }
  }
  return addedCategories(text(bytes), path, previous && text(previous));
};

export const scanArtifacts = (root: string, path = ""): string[] => {
  const findings = new Set<string>();
  for (const entry of readdirSync(join(root, path), { withFileTypes: true })) {
    const relative = path ? path + "/" + entry.name : entry.name;
    if (highRiskPath(relative)) findings.add("High-risk artifact path");
    for (const category of addedCategories(relative, "")) findings.add(category);
    if (entry.isDirectory()) {
      for (const category of scanArtifacts(root, relative)) findings.add(category);
    } else if (entry.isFile()) {
      const file = join(root, relative);
      if (lstatSync(file).size > 32 << 20) {
        findings.add("Oversized artifact requires review");
        continue;
      }
      if (hasHomePath(text(readFileSync(file)))) findings.add("Local home path");
    } else {
      findings.add("Unverifiable artifact entry");
    }
  }
  return [...findings];
};
