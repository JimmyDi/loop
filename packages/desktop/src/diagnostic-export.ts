// Only the local diagnostics endpoint supplies records. Never render caller-provided rows.
type RecordView = {
  schemaVersion?: number;
  page?: number;
  parserVersion?: string;
  transfer?: {
    component: string;
    version?: string;
    received: number;
    total: number;
    retries: number;
    lastProgress?: number;
    httpStatus?: number;
    reason?: string;
  };
  traceId: string;
  created: number;
  updated: number;
  module: string;
  result: string;
  stage: string;
  code?: string;
  causes: string[];
  client: string;
  type: string;
  environment: {
    version: string;
    node: string;
    system: string;
    release: string;
    arch: string;
    memoryMiB: number;
  };
  bytes?: number;
  pages?: number;
  encrypted?: boolean;
  models: string;
  ocr: string;
  backend: string;
  elapsedMs: number;
  stages: Record<string, { status: string; elapsedMs: number; started?: number }>;
};

const iso = (time: number) => new Date(time).toISOString();

// Mirror the Web plain-text preview until its formatter is part of the public API.
const renderText = (row: RecordView) => {
  const env = row.environment;
  const fields = {
    "Trace ID": row.traceId,
    Created: iso(row.created),
    Module: row.module,
    Result: row.result,
    Stage: row.stage,
    Code: row.code ?? "—",
    Causes: row.causes.join(" → ") || "—",
    Client: row.client,
    "File type": row.type,
    Loop: env.version,
    Node: env.node,
    System: [env.system, env.release, env.arch].join(" "),
    "Memory (MiB)": env.memoryMiB,
    Updated: iso(row.updated),
    Schema: row.schemaVersion,
    Page: row.page,
    "PDF.js": row.parserVersion,
    Component: row.transfer?.component,
    Version: row.transfer?.version,
    Received: row.transfer?.received,
    Total: row.transfer?.total,
    Retries: row.transfer?.retries,
    "Last progress (ms)": row.transfer?.lastProgress,
    "HTTP status": row.transfer?.httpStatus,
    Reason: row.transfer?.reason,
    Bytes: row.bytes,
    Pages: row.pages,
    Encrypted: row.encrypted,
    Models: row.models,
    OCR: row.ocr,
    Backend: row.backend,
    "Elapsed (ms)": row.elapsedMs,
  };
  const lines = Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => key + "  " + value);
  for (const [stage, step] of Object.entries(row.stages)) {
    const start = step.started === undefined ? "" : "  " + iso(step.started);
    lines.push(stage + "  " + step.status + "  " + step.elapsedMs + " ms" + start);
  }
  return lines.join("\n");
};

export const verifyDiagnosticExport = async (
  address: string | undefined,
  token: string,
  preview: unknown,
  read: typeof fetch = fetch,
): Promise<boolean> => {
  try {
    if (
      !address ||
      !/^http:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(address) ||
      !token ||
      !preview ||
      typeof preview !== "object" ||
      Object.keys(preview).length !== 2 ||
      !("format" in preview) ||
      !("text" in preview)
    )
      return false;
    const { format, text } = preview;
    if (
      (format !== "json" && format !== "txt") ||
      typeof text !== "string" ||
      !text ||
      Buffer.byteLength(text) > 1048576
    )
      return false;
    const ids: unknown[] =
      format === "json"
        ? JSON.parse(text).map((item: { traceId: unknown }) => item.traceId)
        : text.split("\n\n").map((block) => block.split("\n", 1)[0].slice("Trace ID  ".length));
    if (
      !ids.length ||
      new Set(ids).size !== ids.length ||
      ids.some(
        (id) =>
          typeof id !== "string" ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id),
      )
    )
      return false;
    const response = await read(address + "api/diagnostics", {
      headers: { "x-loop-desktop": token },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const rows: RecordView[] = await response.json();
    const now = Date.now();
    const wanted = new Set(ids);
    const selected = rows.filter(
      (row) => wanted.has(row.traceId) && row.created <= now && row.created > now - 168 * 3600000,
    );
    if (selected.length !== ids.length) return false;
    return (
      text ===
      (format === "json"
        ? JSON.stringify(selected, null, 2)
        : selected.map(renderText).join("\n\n"))
    );
  } catch {
    return false;
  }
};
