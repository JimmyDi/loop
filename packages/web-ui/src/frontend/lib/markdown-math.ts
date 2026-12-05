import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import "katex/dist/katex.min.css";

import { markdownCjk } from "./markdown-cjk";
import { markdownMermaid } from "./markdown-mermaid";

export const mathParser = new Marked(
  { gfm: true, breaks: true },
  { extensions: [markdownCjk] },
  markdownMermaid,
  markedKatex({ throwOnError: false }),
);
