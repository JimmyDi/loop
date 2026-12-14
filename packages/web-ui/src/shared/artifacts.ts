import type { SessionArtifact } from "@loop/coding-agent";
import { isTextFileName } from "./prompt-files";

export type ArtifactRef = { sessionId: string; artifactId: string; name: string; uploaded?: true };
export type SessionArtifactEntry = ArtifactRef & Pick<SessionArtifact, "createdAt" | "size">;
export type ArtifactGroup = {
  id: string;
  workspaceId: string | null;
  title?: string;
  artifacts: Omit<SessionArtifact, "path">[];
};

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const MAX_ARTIFACT_REFS = 32;
export const validArtifactRefs = (value: unknown): value is ArtifactRef[] =>
  Array.isArray(value) &&
  value.length <= MAX_ARTIFACT_REFS &&
  value.every(
    (row) =>
      row &&
      typeof row.sessionId === "string" &&
      uuid.test(row.sessionId) &&
      typeof row.artifactId === "string" &&
      uuid.test(row.artifactId) &&
      typeof row.name === "string" &&
      (row.uploaded === undefined || row.uploaded === true) &&
      row.name.length > 0 &&
      row.name.length <= 255 &&
      !row.name.includes("/") &&
      !row.name.includes("\\") &&
      row.name !== "." &&
      row.name !== "..",
  );

const extensionsByType = {
  document: ["txt", "text", "doc", "docx", "odt", "rtf"],
  spreadsheet: ["csv", "tsv", "xls", "xlsx", "xlsm", "ods"],
  presentation: ["ppt", "pptx", "odp", "key"],
  pdf: ["pdf"],
  image: ["gif", "jpg", "jpeg", "png", "webp"],
  video: ["mp4", "webm", "mov", "ogv"],
  audio: ["mp3", "wav", "m4a", "aac", "ogg", "oga", "flac"],
  website: ["html", "htm"],
  markdown: ["md", "markdown", "mdx"],
} as const;

export type ArtifactType = keyof typeof extensionsByType | "code" | "file";
const extensionTypes = Object.entries(extensionsByType).flatMap(([type, extensions]) =>
  extensions.map((extension) => [extension, type as ArtifactType] as const),
);
const typesByExtension = new Map<string, ArtifactType>(extensionTypes);
export const artifactTypes: readonly ArtifactType[] = [
  ...(Object.keys(extensionsByType) as (keyof typeof extensionsByType)[]),
  "code",
  "file",
];

export const artifactType = (name: string): ArtifactType => {
  const extension = name.includes(".") ? (name.split(".").at(-1)?.toLowerCase() ?? "") : "";
  return typesByExtension.get(extension) ?? (extension && isTextFileName(name) ? "code" : "file");
};

export const artifactHref = (ref: ArtifactRef) =>
  "/api/sessions/" + ref.sessionId + "/artifacts/" + ref.artifactId;

export const attachmentHref = (target: string, ref: ArtifactRef) =>
  "/api/sessions/" + target + "/artifact-attachments/" + ref.sessionId + "/" + ref.artifactId;

export type ArtifactAttachment = ArtifactRef & { path: string };
const attachmentPrefix = "Attached generated file (local file reference):\n";
const uploadPrefix = "Attached uploaded file (local file reference):\n";
export const artifactContent = (attachment: ArtifactAttachment) =>
  (attachment.uploaded ? uploadPrefix : attachmentPrefix) + JSON.stringify(attachment);
export const readArtifactContent = (text: string): ArtifactAttachment | undefined => {
  const uploaded = text.startsWith(uploadPrefix);
  const prefix = uploaded ? uploadPrefix : attachmentPrefix;
  if (!text.startsWith(prefix)) return;
  try {
    const parsed: unknown = JSON.parse(text.slice(prefix.length));
    if (
      validArtifactRefs([parsed]) &&
      typeof (parsed as ArtifactAttachment).path === "string" &&
      uploaded === ((parsed as ArtifactAttachment).uploaded === true)
    )
      return parsed as ArtifactAttachment;
  } catch {
    return;
  }
};
