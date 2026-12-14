import type { Message } from "@earendil-works/pi-ai";
import type { StreamFn } from "@loop/agent";

import type { SessionManager } from "../session-manager";
import {
  imageMimeType,
  readImageFile,
  readImageLimit,
  readModelImageLimit,
} from "../tools/readers/image";
import { artifactIdPattern } from "./session-artifacts";

// This is the persisted Web artifact-reference text block, including older sessions.
const prefix = "Attached generated file (local file reference):\n";

const imageReference = (text: string) => {
  if (!text.startsWith(prefix)) return;
  try {
    const ref = JSON.parse(text.slice(prefix.length));
    if (
      typeof ref?.sessionId === "string" &&
      artifactIdPattern.test(ref.sessionId) &&
      typeof ref.artifactId === "string" &&
      artifactIdPattern.test(ref.artifactId) &&
      typeof ref.name === "string" &&
      imageMimeType(ref.name) &&
      typeof ref.path === "string"
    )
      return {
        sessionId: ref.sessionId as string,
        artifactId: ref.artifactId as string,
        name: ref.name as string,
        path: ref.path as string,
      };
  } catch {
    // Ordinary user text can start with the same prefix.
  }
};

const projectMessage = async (
  manager: SessionManager,
  message: Message,
  vision: boolean,
  signal: AbortSignal,
): Promise<Message> => {
  if (message.role !== "user" || typeof message.content === "string") return message;
  const inline = message.content.filter((part) => part.type === "image");
  let count = inline.length;
  let remaining =
    readImageLimit -
    inline.reduce((size, image) => size + Buffer.byteLength(image.data, "base64"), 0);
  const content: typeof message.content = [];
  let changed = false;
  for (const part of message.content) {
    signal.throwIfAborted();
    const ref = part.type === "text" ? imageReference(part.text) : undefined;
    if (!ref || part.type !== "text") {
      content.push(part);
      continue;
    }
    changed = true;
    let notice =
      "The current model does not support visual input. This image is attached as a file reference.";
    if (vision && (count >= readModelImageLimit || remaining <= 0)) {
      notice =
        "The image exceeds this message's remaining image budget. Use read on the saved file if needed.";
    } else if (vision) {
      try {
        const saved = await manager.findArtifactAttachment(ref.sessionId, ref.artifactId);
        if (saved?.name !== ref.name || saved.path !== ref.path)
          throw new Error("Image attachment is unavailable");
        const image = await readImageFile(saved.path, signal, remaining, true);
        count++;
        remaining -= Buffer.byteLength(image.data, "base64");
        content.push(part, image);
        continue;
      } catch {
        signal.throwIfAborted();
        notice =
          "The saved image is unavailable, invalid, or exceeds the remaining image budget. Its file reference is preserved.";
      }
    }
    content.push({ ...part, text: part.text + "\n" + notice });
  }
  return changed ? { ...message, content } : message;
};

export const withAttachmentVision =
  (manager: SessionManager, stream: StreamFn): StreamFn =>
  async (model, context, options, metadata) => {
    const signal = options?.signal ?? new AbortController().signal;
    const messages: Message[] = [];
    for (const message of context.messages)
      messages.push(await projectMessage(manager, message, model.input.includes("image"), signal));
    return stream(model, { ...context, messages }, options, metadata);
  };
