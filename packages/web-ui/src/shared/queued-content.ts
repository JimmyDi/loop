import type { PromptContent } from "@loop/coding-agent";

import { readFileContent } from "./prompt-files";
import type { PromptFile } from "./prompt-files";
import { readFormContent } from "./prompt-form";
import type { PromptForm } from "./prompt-form";
import type { PromptImage } from "./prompt-images";
import { readArtifactContent } from "./artifacts";
import type { ArtifactAttachment } from "./artifacts";

export const queuedContent = (content: PromptContent) => {
  const images: PromptImage[] = [];
  const files: PromptFile[] = [];
  const artifacts: ArtifactAttachment[] = [];
  let form: PromptForm | undefined;
  if (typeof content === "string") return { text: content, images, files, form, artifacts };

  const text: string[] = [];
  for (const part of content) {
    if (part.type === "image") {
      images.push(part);
      continue;
    }
    const file = readFileContent(part.text);
    if (file) {
      files.push(file);
      continue;
    }
    const artifact = readArtifactContent(part.text);
    if (artifact) {
      artifacts.push(artifact);
      continue;
    }
    const submitted = readFormContent(part.text);
    if (submitted) form ??= submitted;
    else text.push(part.text);
  }
  return { text: text.join("\n"), images, files, form, artifacts };
};
