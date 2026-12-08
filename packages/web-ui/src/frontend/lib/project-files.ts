const projectFilesPath = (sessionId: string): string =>
  "/sessions/" + encodeURIComponent(sessionId) + "/project-files";

export const projectFileSearchUrl = (sessionId: string, query: string): string =>
  projectFilesPath(sessionId) + "/search?" + new URLSearchParams({ q: query });

export const projectFilesUrl = (
  sessionId: string,
  mode: "" | "/preview" | "/image" | "/media",
  path: string,
  offset = 0,
): string =>
  projectFilesPath(sessionId) +
  mode +
  "?" +
  new URLSearchParams(offset ? { path, offset: String(offset) } : { path });
