import { randomUUID } from "node:crypto";
import { KnowledgeLibrary } from "@loop/coding-agent";
import type { KnowledgePageProgress } from "../../shared/knowledge";
import { HttpError } from "../http/errors";

type Batch = {
  controller: AbortController;
  ids: string[];
  progress?: KnowledgePageProgress;
  pending?: Promise<void>;
  expiry?: NodeJS.Timeout;
};

// Keep ownership on the server even when a response is lost after insertion.
export const knowledgeBatches = () => {
  const batches = new Map<string, Batch>();
  return async (
    library: KnowledgeLibrary,
    key: string,
    method: string,
    upload: (
      signal: AbortSignal,
      report: (page: number, total: number) => void,
    ) => Promise<{ id: string }>,
  ) => {
    const batch = batches.get(key);
    const expire = (id: string, state: Batch) => {
      state.expiry = setTimeout(() => batches.delete(id), 60 * 60 * 1000).unref();
    };
    if (key === "start" && method === "POST") {
      const id = randomUUID();
      const state = { controller: new AbortController(), ids: [] };
      batches.set(id, state);
      expire(id, state);
      return { batch: id };
    }
    if (!batch) throw new HttpError(404, "knowledge_batch_missing");
    if (method === "DELETE") {
      batch.controller.abort();
      await batch.pending;
      const limit = KnowledgeLibrary.limits.documents;
      while (batch.ids.length) {
        library.remove(batch.ids.slice(0, limit));
        batch.ids.splice(0, limit);
      }
      clearTimeout(batch.expiry);
      // A client can retry DELETE if the confirmation was lost.
      batch.expiry = setTimeout(() => batches.delete(key), 60_000).unref();
      return;
    }
    if (batch.controller.signal.aborted) throw new HttpError(404, "knowledge_batch_missing");
    if (method === "GET") return { progress: batch.progress };
    if (batch.pending) throw new HttpError(409, "knowledge_batch_busy");
    if (method === "PUT") {
      clearTimeout(batch.expiry);
      batches.delete(key);
      return;
    }
    if (method !== "POST") throw new HttpError(405, "method_not_allowed");
    clearTimeout(batch.expiry);
    const result = upload(batch.controller.signal, (page, total) => {
      batch.progress = { page, total };
    });
    batch.pending = result.then(
      ({ id }) => {
        batch.ids.push(id);
      },
      () => {},
    );
    try {
      return await result;
    } finally {
      delete batch.progress;
      delete batch.pending;
      expire(key, batch);
    }
  };
};
