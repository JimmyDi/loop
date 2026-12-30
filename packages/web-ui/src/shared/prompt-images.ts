import type { PromptContent } from "@loop/coding-agent";
import type { KnowledgeSource } from "./knowledge";
import { fileContent } from "./prompt-files";
import type { PromptFile } from "./prompt-files";

import { formContent } from "./prompt-form";
import type { PromptForm } from "./prompt-form";
import { artifactContent } from "./artifacts";
import type { ArtifactAttachment } from "./artifacts";

export type PromptImage = Extract<Exclude<PromptContent, string>[number], { type: "image" }> & {
  name?: string;
};

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

export const validImages = (value: unknown): value is PromptImage[] =>
  Array.isArray(value) &&
  value.length <= MAX_IMAGES &&
  value.every(
    (image) =>
      image?.type === "image" &&
      IMAGE_TYPES.includes(image.mimeType) &&
      typeof image.data === "string" &&
      image.data.length > 0 &&
      image.data.length <= Math.ceil(MAX_IMAGE_BYTES / 3) * 4 &&
      image.data.length % 4 === 0 &&
      /^[A-Za-z0-9+/]+={0,2}$/.test(image.data),
  ) &&
  value.reduce(
    (size, image) =>
      size +
      (image.data.length * 3) / 4 -
      (image.data.endsWith("==") ? 2 : image.data.endsWith("=") ? 1 : 0),
    0,
  ) <= MAX_IMAGE_BYTES;

export const promptContent = (
  text: string,
  images: PromptImage[] = [],
  files: PromptFile[] = [],
  form?: PromptForm,
  artifacts: ArtifactAttachment[] = [],
  sources: KnowledgeSource[] = [],
): PromptContent => {
  if (!images.length && !files.length && !form && !artifacts.length && !sources.length) return text;
  const parts: Exclude<PromptContent, string> = [
    ...(text ? [{ type: "text" as const, text }] : []),
    ...(form ? [{ type: "text" as const, text: formContent(form) }] : []),
    ...images.map(({ type, data, mimeType }) => ({ type, data, mimeType })),
    ...files.map((file) => ({ type: "text" as const, text: fileContent(file) })),
    ...artifacts.map((file) => ({ type: "text" as const, text: artifactContent(file) })),
  ];
  // Keep display metadata with the first block, even for image-only messages.
  if (sources.length && parts[0])
    Object.assign(parts[0], { knowledgeSources: structuredClone(sources) });
  return parts;
};
