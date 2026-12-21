import { updatePanelTabs } from "../state/panel-tabs-store";
import { ApiError, command } from "./api";

const defaultAppDocument = /[.](?:docx?|xlsx?|pptx?|pages|numbers|key|odt|ods|odp|rtf|pdf)$/i;

export const fileActionsPath = (sessionId: string, path: string) =>
  "/sessions/" + encodeURIComponent(sessionId) + "/files/actions?path=" + encodeURIComponent(path);

export const openMessagePath = async (sessionId: string, href: string) => {
  const url = new URL(href, "http://localhost");
  const source = url.searchParams.get("path");
  if (!source) return;
  const line = /^#L[1-9]\d*$/.test(url.hash) ? Number(url.hash.slice(2)) : undefined;
  let path = source;
  let link: string | undefined;
  let error: unknown;
  try {
    const result = await command<
      { kind: "directory" } | { kind: "file"; path: string; id: string }
    >("/sessions/" + encodeURIComponent(sessionId) + "/project-files/open", source);
    if (result.kind === "directory") return;
    path = result.path;
    if (!line && defaultAppDocument.test(path)) {
      try {
        await command(fileActionsPath(sessionId, source), { action: "open" });
      } catch (cause) {
        const status = cause instanceof ApiError ? cause.status : 0;
        const code = status === 404 ? "project_file_not_found" : "file_open_failed";
        throw new ApiError(code, "Could not open the file in the default app.", status);
      }
      return;
    }
    link = result.id;
  } catch (cause) {
    error = cause;
  }
  const id = "linked-file:" + path;
  const title = path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
  const tab = {
    id,
    title,
    content: {
      kind: "linked-file" as const,
      path,
      link,
      line,
      error,
      jump: line ? crypto.randomUUID() : undefined,
    },
  };
  updatePanelTabs(sessionId, (state) => ({
    open: true,
    active: id,
    tabs: state.tabs.some((item) => item.id === id)
      ? state.tabs.map((item) => (item.id === id ? tab : item))
      : [...state.tabs, tab],
  }));
};
