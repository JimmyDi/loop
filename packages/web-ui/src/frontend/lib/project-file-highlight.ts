import { highlightCode } from "./markdown-highlight";

const fileLanguages = new Map([
  ["dockerfile", "dockerfile"],
  ["makefile", "makefile"],
]);
const extensionLanguages = new Map([
  ["cjs", "javascript"],
  ["mjs", "javascript"],
  ["tsx", "typescript"],
  ["jsx", "javascript"],
  ["jsonl", "json"],
]);

export const highlightProjectFile = (path: string, text: string): string | undefined => {
  if (!text || text.length > 64 * 1024) return;
  const name = path.toLowerCase().split("/").at(-1) ?? "";
  const extension = name.includes(".") ? name.split(".").at(-1)! : "";
  const language = fileLanguages.get(name) ?? extensionLanguages.get(extension) ?? extension;
  return language ? highlightCode(text, language) : undefined;
};
