import type { CodemodeResult } from "@earendil-works/pi-codemode";
import type { AgentTool } from "@loop/agent";

import { estimateTextTokens } from "../context-budget";

const MAX_TEXT_BYTES = 20 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

// Each token covers at most four bytes. Reserve 224 bytes for the notice.
const preview = (source: string, limit: number) => {
  const budget = Math.max(0, limit - 56);
  let end = 0;
  let tokens = 0;
  for (const char of source) {
    tokens += char.codePointAt(0)! <= 127 ? 0.25 : estimateTextTokens(char);
    if (tokens > budget) break;
    end += char.length;
  }
  const raw = source.trimEnd();
  const start = raw.length - raw.trimStart().length;
  if (raw[start] === "[" && raw.endsWith("]")) {
    try {
      const total = JSON.parse(raw).length;
      // Keep original numeric literals and escaped strings intact.
      let shown = 0;
      let stop = start + 1;
      let depth = 0;
      let quoted = false;
      for (let i = start + 1; i < Math.min(end, raw.length); i++) {
        const c = raw[i];
        if (quoted && c === "\\") i++;
        else if (c === '"') quoted = !quoted;
        else if (!quoted) {
          if (depth === 0 && (c === "," || c === "]")) {
            shown++;
            stop = i;
          } else if (c === "[" || c === "{") depth++;
          else if (c === "]" || c === "}") depth--;
        }
      }
      return {
        kept: budget ? (shown ? raw.slice(start, stop) + "]" : "[]") : "",
        count: ", showing " + Math.min(shown, total) + " of " + total + " items",
      };
    } catch {
      /* Multiple output blocks can also start and end with brackets. */
    }
  }
  if (source.includes("\n")) {
    const lines = source.slice(0, end + 1).split("\n");
    lines.pop();
    let total = Number(!source.endsWith("\n"));
    for (const char of source) if (char === "\n") total++;
    return {
      kept: lines.join("\n"),
      count: ", showing " + lines.length + " of " + total + " lines",
    };
  }
  return { kept: source.slice(0, end), count: "" };
};

/** Keep partial output for failures or explicit previews; reject oversized successful output by default. */
export const renderCodemodeOutput = (
  result: CodemodeResult,
  maxOutputTokens = 5000,
  strict = true,
  uncertainTools: readonly string[] = [],
): Awaited<ReturnType<AgentTool["execute"]>> => {
  maxOutputTokens = Math.min(5000, maxOutputTokens);
  const texts: string[] = [];
  const images: Awaited<ReturnType<AgentTool["execute"]>> = [];
  let imageBytes = 0;
  for (const item of result.output) {
    if (item.type === "text") {
      texts.push(item.text);
    } else {
      imageBytes += Buffer.byteLength(item.data, "base64");
      if (imageBytes <= MAX_IMAGE_BYTES) images.push(item);
    }
  }
  if (result.ok && result.value !== undefined) {
    texts.push(typeof result.value === "string" ? result.value : JSON.stringify(result.value));
  }

  const status = result.ok ? "Script completed" : "Script failed";
  const payload = texts.join("\n");
  let text = [status + ".", ...texts].join("\n");
  const overflow =
    Buffer.byteLength(text) > MAX_TEXT_BYTES || estimateTextTokens(text) > maxOutputTokens;
  if (overflow) {
    const failed = strict && result.ok;
    const { kept, count } = failed ? { kept: "", count: "" } : preview(payload, maxOutputTokens);
    text =
      (failed ? "Script overflow" : status + " with TRUNCATED output") +
      " (kept ~" +
      estimateTextTokens(kept) +
      "/~" +
      estimateTextTokens(payload) +
      " tokens, " +
      Buffer.byteLength(kept) +
      "/" +
      Buffer.byteLength(payload) +
      " bytes" +
      count +
      ")." +
      "\nIncomplete data. Filter or paginate before drawing conclusions." +
      (kept ? "\n" + kept : "");
  }
  const content: Awaited<ReturnType<AgentTool["execute"]>> = [{ type: "text", text }, ...images];
  if (imageBytes > MAX_IMAGE_BYTES)
    content.push({
      type: "text",
      text: "Some images omitted because the image output limit was exceeded.",
    });
  if (!result.ok) {
    content.push({
      type: "text",
      text:
        "Script error (" +
        result.error.kind +
        "): " +
        result.error.message.slice(0, 1000) +
        "\nCompleted or dispatched tool calls are not rolled back. No automatic retry was performed.",
    });
  }
  if (result.calls.length) {
    content.push({
      type: "text",
      text:
        "Nested calls: " +
        result.calls
          .slice(0, 64)
          .map((call) => call.name + " (" + call.status + ")")
          .join(", ") +
        (result.calls.length > 64 ? "; additional calls omitted." : ""),
    });
  }
  if (uncertainTools.length)
    content.push({
      type: "text",
      text:
        "Unknown MCP outcome for " +
        [...new Set(uncertainTools)].join(", ") +
        ". Check the external state with read-only tools before repeating any change.",
    });
  if (overflow && strict && result.ok) {
    const guidance = result.calls.length
      ? ""
      : "\nFor discovery, page with await searchTools(query, {limit: 3, offset: 0}). In a separate script, return only needed fields from await describeTool(name).";
    throw new Error(
      content.map((part) => (part.type === "text" ? part.text : "")).join("\n") +
        guidance +
        "\nCompleted or dispatched tool calls are not rolled back. No automatic retry was performed.",
    );
  }
  return content;
};
