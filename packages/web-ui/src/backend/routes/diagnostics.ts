import { randomUUID } from "node:crypto";
import type { DiagnosticTrace, DiagnosticStore, KnowledgeOcr } from "@loop/coding-agent";
import type { BusinessContext } from "../http/business-context";
import { HttpError } from "../http/errors";
import { requiredString, readBody } from "../http/input";

// A clear can be followed by reuse of both client-supplied identifiers and timestamps.
const revisions = new WeakMap<DiagnosticStore, string>();
const owners = new WeakMap<DiagnosticTrace, DiagnosticStore>();

const revision = (store: DiagnosticStore) => {
  const value = revisions.get(store) ?? randomUUID();
  revisions.set(store, value);
  return value;
};

export const failureSummary = (trace?: DiagnosticTrace) => {
  const row = trace?.summary();
  const store = trace && owners.get(trace);
  return row && store ? { ...row, revision: revision(store) } : row;
};

export const attemptKey = (trace?: DiagnosticTrace) => {
  const row = trace?.summary();
  if (trace && row) return { traceId: row.traceId, generation: trace.generation };
};

export const failAttempt = (trace: DiagnosticTrace | undefined, error: unknown): never => {
  if (!trace) throw error;
  trace.fail(error);
  const failure = error instanceof HttpError ? error : new HttpError(500, "operation_failed");
  failure.diagnostic = failureSummary(trace);
  throw failure;
};

export const startAttempt = (
  store: DiagnosticStore,
  request: Request,
  type: string,
  ocr?: KnowledgeOcr,
) => {
  const headers = request.headers;
  try {
    const available = (resource?: KnowledgeOcr) => {
      try {
        return resource?.status().installed;
      } catch {
        return undefined;
      }
    };
    const trace = store.start({
      traceId: headers.get("x-loop-trace"),
      created: Number(headers.get("x-loop-created")),
      client: headers.get("x-loop-client"),
      type,
      bytes: Number(
        headers.get("x-loop-size") ??
          (headers.get("content-type")?.startsWith("application/json")
            ? undefined
            : (headers.get("content-length") ?? undefined)),
      ),
      ocr: available(ocr),
    });
    owners.set(trace, store);
    return trace;
  } catch {
    return undefined;
  }
};

export const diagnosticRoutes = (store: DiagnosticStore) => {
  const startup = store.ready();
  return async (request: Request, url: URL, context: BusinessContext) => {
    const current = url.pathname === "/api/diagnostics/current";
    if (!current && url.pathname !== "/api/diagnostics") return;
    if (context.remote) throw new HttpError(403, "forbidden");
    if (request.method !== "DELETE") await startup;
    const reply = (data: unknown) =>
      Response.json(data, { headers: { "Cache-Control": "no-store" } });
    const currentReply = (row: ReturnType<DiagnosticStore["current"]>) =>
      reply(row ? { ...row, revision: revision(store) } : null);
    if (current) {
      if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
      const body = await readBody(request, 1024);
      const document = requiredString(body, "documentId");
      const expected = body.expected;
      if (expected === undefined) return currentReply(store.current(document));
      if (
        !expected ||
        typeof expected !== "object" ||
        !("traceId" in expected) ||
        typeof expected.traceId !== "string"
      )
        throw new HttpError(400, "invalid_attempt");
      const generation = "generation" in expected ? expected.generation : undefined;
      if (generation !== undefined && typeof generation !== "string")
        throw new HttpError(400, "invalid_attempt");
      return currentReply(store.current(document, { traceId: expected.traceId, generation }));
    }
    if (request.method === "GET") {
      const rows = store.list(url.searchParams.get("id") ?? undefined);
      if (url.searchParams.get("revision") !== "1") return reply(rows);
      return reply(rows.map((row) => ({ ...row, revision: revision(store) })));
    }
    if (request.method === "DELETE" && request.headers.get("x-loop-confirm") === "clear") {
      await store.clear();
      revisions.delete(store);
      return reply({});
    }
    if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
    const body = await readBody(request, 1024);
    const trace = startAttempt(store, request, String(body.type));
    if (body.code === "network") trace?.enter("upload");
    trace?.fail(new Error(String(body.code)));
    return currentReply(trace?.summary());
  };
};
