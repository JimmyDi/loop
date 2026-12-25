import { KnowledgeManager, KnowledgeLibrary } from "@loop/coding-agent";
import { HttpError } from "../http/errors";

export const knowledgePreview = async (
  agentDir: string | undefined,
  session: string,
  id: string,
  page: unknown,
  signal: AbortSignal,
) => {
  if (page === undefined) {
    const library = new KnowledgeLibrary(agentDir);
    const file = library.sources(session).some((source) => source.id === id) && library.open(id);
    if (!file) throw new HttpError(404, "document_missing");
    return { kind: "text", text: file.text };
  }
  if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1)
    throw new HttpError(400, "invalid_page");
  try {
    return (await new KnowledgeManager(session, agentDir).readPage(id, page, signal)).image;
  } catch {
    signal.throwIfAborted();
    throw new HttpError(404, "document_missing");
  }
};
