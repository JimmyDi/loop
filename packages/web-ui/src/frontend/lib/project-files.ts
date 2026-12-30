import type { ProjectFilePreview } from "../../shared/project-files";
import { api } from "./api";

const projectFilesPath = (sessionId: string): string =>
  "/sessions/" + encodeURIComponent(sessionId) + "/project-files";

export const projectFileSearchUrl = (sessionId: string, query: string): string =>
  projectFilesPath(sessionId) + "/search?" + new URLSearchParams({ q: query });

export const projectFilesUrl = (
  sessionId: string,
  mode: "" | "/preview" | "/image" | "/media",
  path: string,
  offset = 0,
  link?: string,
): string =>
  projectFilesPath(sessionId) +
  mode +
  "?" +
  new URLSearchParams([
    [link ? "link" : "path", link ?? path],
    ...(offset ? [["offset", String(offset)]] : []),
  ]);

export const projectFilePreview = (
  sessionId: string,
  path: string,
  offset: number,
  link?: string,
) => ({
  queryKey: ["project-file-preview", sessionId, link ? { link } : path, offset],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api<ProjectFilePreview>(projectFilesUrl(sessionId, "/preview", path, offset, link), { signal }),
});

export const readProjectFileText = async (sessionId: string, path: string, link?: string) => {
  const parts: string[] = [];
  let offset = 0;
  while (true) {
    const page = await api<ProjectFilePreview>(
      projectFilesUrl(sessionId, "/preview", path, offset, link),
    );
    if (page.kind !== "text") throw new Error("File text unavailable");
    parts.push(page.text);
    if (page.nextOffset === undefined) return parts.join("");
    if (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset)
      throw new Error("Invalid file offset");
    offset = page.nextOffset;
  }
};
