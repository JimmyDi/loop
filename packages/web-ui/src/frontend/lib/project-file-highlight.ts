import hljs from "highlight.js";

import { highlightCode } from "./markdown-highlight";

const hosts = hljs.newInstance();
hosts.registerLanguage("hosts", (syntax) => ({
  contains: [
    syntax.HASH_COMMENT_MODE,
    {
      scope: "number",
      match: /^(?:[ \t]*)(?:[\da-f]*:[\da-f:.]+|(?:\d{1,3}\.){3}\d{1,3})(?=\s|$)/im,
    },
    { scope: "title", match: /[\w.-]+/ },
  ],
}));

const fileLanguages = new Map([
  ["dockerfile", "dockerfile"],
  ["makefile", "makefile"],
]);
const extensionLanguages = new Map([
  ["md", "markdown"],
  ["yml", "yaml"],
  ["cjs", "javascript"],
  ["mjs", "javascript"],
  ["tsx", "typescript"],
  ["jsx", "javascript"],
  ["jsonl", "json"],
]);

export const highlightProjectFile = (path: string, text: string): string | undefined => {
  if (!text || text.length > 512 * 1024) return;
  const name = path.toLowerCase().replaceAll("\\", "/").split("/").at(-1) ?? "";
  const extension = name.includes(".") ? name.split(".").at(-1)! : "";
  const language = fileLanguages.get(name) ?? extensionLanguages.get(extension) ?? extension;
  if (name === "hosts") return hosts.highlight(text, { language: "hosts" }).value;
  if (text.length > 64 * 1024 && !["markdown", "yaml", "json"].includes(language)) return;
  return language ? highlightCode(text, language) : undefined;
};
