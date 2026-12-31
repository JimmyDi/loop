import { KnowledgeLibrary } from "@loop/coding-agent";
import { HttpError } from "../http/errors";

export const selection = (ids: unknown): string[] => {
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > KnowledgeLibrary.limits.documents ||
    !ids.every((id) => typeof id === "string" && id.length > 0)
  )
    throw new HttpError(400, "invalid_selection");
  return ids;
};

export const promptSources = (agentDir: string | undefined, session: string, ids: unknown) => {
  const selected = new Set(selection(ids));
  return new KnowledgeLibrary(agentDir)
    .sources(session)
    .filter(({ id }) => selected.has(id))
    .map(({ id, name }) => ({ id, name }));
};
