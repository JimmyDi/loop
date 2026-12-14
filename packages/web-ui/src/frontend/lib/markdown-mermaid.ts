import { type MarkedExtension, Renderer } from "marked";

const opening = /^ {0,3}(`{3,}|~{3,})[^\n]*\n/;
const closing = /(?:^|\n) {0,3}(`{3,}|~{3,})[ \t]*\n*$/;

export const markdownMermaid: MarkedExtension = {
  renderer: {
    code(token) {
      if (token.lang?.trimStart().match(/^\S+/)?.[0] !== "mermaid") return false;

      const start = opening.exec(token.raw);
      if (start?.[1] && closing.exec(token.raw.slice(start[0].length))?.[1]?.startsWith(start[1])) {
        return false;
      }

      return Renderer.prototype.code
        .call(this, token)
        .replace("<code ", '<code data-mermaid-open="" ');
    },
  },
};
