import { countLines } from "./structure";
import { knowledgeLimits } from "./limits";

export const extractedText = () => {
  const lines: string[] = [];
  let size = 0;
  let nextLine = 1;
  const append = (line: string) => {
    size += Buffer.byteLength(line) + (lines.length ? 1 : 0);
    if (size > knowledgeLimits.documentBytes) throw new Error("knowledge_text_too_large");
    lines.push(line);
    nextLine += countLines(line);
  };
  return { append, nextLine: () => nextLine, text: () => lines.join("\n") };
};
