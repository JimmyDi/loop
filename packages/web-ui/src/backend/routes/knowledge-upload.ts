import { KnowledgeLibrary } from "@loop/coding-agent";
import { isKnowledgeFile } from "../../shared/knowledge";
import { HttpError } from "../http/errors";

async function* readUpload(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export const importKnowledge = async (library: KnowledgeLibrary, request: Request, url: URL) => {
  if (request.headers.get("content-type") !== "application/octet-stream")
    throw new HttpError(415, "binary_required");
  const name = url.searchParams.get("name") ?? "";
  if (!request.body || !isKnowledgeFile(name)) throw new HttpError(400, "invalid_document");
  if (Number(request.headers.get("content-length")) > KnowledgeLibrary.limits.uploadBytes)
    throw new HttpError(413, "knowledge_upload_too_large");
  try {
    return { id: await library.importFile(name, readUpload(request.body), request.signal) };
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof Error) {
      if (["knowledge_text_too_large", "knowledge_upload_too_large"].includes(error.message))
        throw new HttpError(413, error.message);
      if (error.message === "knowledge_no_text") throw new HttpError(422, error.message);
      if ("code" in error && error.code !== "ERR_ENCODING_INVALID_ENCODED_DATA") throw error;
    }
    throw new HttpError(400, "invalid_document");
  }
};
