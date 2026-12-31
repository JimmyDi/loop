import { randomUUID } from "node:crypto";
import {
  KnowledgeLibrary,
  type KnowledgeResources,
  type DiagnosticStore,
  type DiagnosticTrace,
} from "@loop/coding-agent";
import {
  knowledgeModelsReady,
  isKnowledgeFile,
  type KnowledgeUpload,
} from "../../shared/knowledge";
import { attemptKey, failAttempt, failureSummary, startAttempt } from "./diagnostics";
import { requiredString } from "../http/input";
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

export const importKnowledge = async (
  library: KnowledgeLibrary,
  request: Request,
  url: URL,
  signal: AbortSignal,
  onProgress?: (page: number, total: number) => void,
  trace?: DiagnosticTrace,
) => {
  if (request.headers.get("content-type") !== "application/octet-stream")
    throw new HttpError(415, "binary_required");
  const name = url.searchParams.get("name") ?? "";
  if (!request.body || !isKnowledgeFile(name)) throw new HttpError(400, "invalid_document");
  if (Number(request.headers.get("content-length")) > KnowledgeLibrary.limits.uploadBytes)
    throw new HttpError(413, "knowledge_upload_too_large");
  try {
    return {
      id: await library.importFile(name, readUpload(request.body), signal, onProgress, trace),
      attempt: attemptKey(trace),
    };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error) {
      if (["knowledge_text_too_large", "knowledge_upload_too_large"].includes(error.message))
        throw new HttpError(413, error.message);
      if (
        ["knowledge_no_text", "knowledge_ocr_required", "knowledge_ocr_failed"].includes(
          error.message,
        )
      )
        throw new HttpError(422, error.message);
      if ("code" in error && error.code !== "ERR_ENCODING_INVALID_ENCODED_DATA") throw error;
    }
    throw new HttpError(400, "invalid_document");
  }
};

type Job = { status: KnowledgeUpload | HttpError; controller: AbortController };

// Hand off only after the upload has been fully consumed. Existing synchronous clients
// continue receiving the document id. Keep completed results briefly for late polls.
export const knowledgeUploads = () => {
  const jobs = new Map<string, Job>();
  return async (
    library: KnowledgeLibrary,
    request: Request,
    url: URL,
    trace?: DiagnosticTrace,
  ): Promise<KnowledgeUpload | undefined> => {
    if (request.method === "GET" || request.method === "DELETE") {
      const key = url.searchParams.get("job") ?? "";
      const job = jobs.get(key);
      if (!job) throw new HttpError(404, "knowledge_import_missing");
      if (request.method === "DELETE") {
        job.controller.abort();
        jobs.delete(key);
        return;
      }
      if (job.status instanceof HttpError) throw job.status;
      return job.status;
    }
    if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
    if (url.searchParams.get("progress") !== "1")
      return importKnowledge(library, request, url, request.signal, undefined, trace);
    const key = randomUUID();
    const controller = new AbortController();
    const abort = () => controller.abort();
    request.signal.throwIfAborted();
    request.signal.addEventListener("abort", abort, { once: true });
    const started = Promise.withResolvers<KnowledgeUpload>();
    let job: Job | undefined;
    const progress = (page: number, total: number) => {
      const status = { job: key, page, total };
      if (job) {
        job.status = status;
        return;
      }
      request.signal.removeEventListener("abort", abort);
      job = { controller, status };
      jobs.set(key, job);
      started.resolve(status);
    };
    const result = importKnowledge(library, request, url, controller.signal, progress, trace)
      .then(
        (value) => {
          if (job) job.status = value;
          return value;
        },
        (error) => {
          if (!job) throw error;
          job.status =
            error instanceof HttpError ? error : new HttpError(500, "knowledge_ocr_failed");
          job.status.diagnostic = failureSummary(trace);
          return job.status;
        },
      )
      .finally(() => {
        request.signal.removeEventListener("abort", abort);
        if (job) setTimeout(() => jobs.delete(key), 60_000).unref();
      });
    const response = await Promise.race([started.promise, result]);
    if (response instanceof HttpError) throw response;
    return response;
  };
};

export const importWord = async (
  library: KnowledgeLibrary,
  request: Request,
  store: DiagnosticStore,
  body: Record<string, unknown>,
  validate: (trace?: DiagnosticTrace) => void,
) => {
  const trace = startAttempt(store, request, "docx");
  try {
    const name = requiredString(body, "name");
    validate(trace);
    trace?.enter("upload");
    const data = Buffer.from(requiredString(body, "data"), "base64");
    return {
      id: await library.importWord(name, data, request.signal, trace),
      attempt: attemptKey(trace),
    };
  } catch (error) {
    return failAttempt(trace, error);
  }
};

export const requireModels = (resources: KnowledgeResources, trace?: DiagnosticTrace) => {
  const ready = knowledgeModelsReady(resources.status());
  trace?.modelReady(ready);
  if (!ready) throw new HttpError(409, "knowledge_models_required");
};
