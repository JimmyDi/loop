// Only the local diagnostics endpoint supplies records. Never render caller-provided rows.
type RecordView = { traceId: string; created: number };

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
      format !== "jsonl" ||
      typeof text !== "string" ||
      !text.endsWith("\n") ||
      Buffer.byteLength(text) > 1048576
    )
      return false;
    const ids: unknown[] = text
      .slice(0, -1)
      .split("\n")
      .map((line) => JSON.parse(line).traceId);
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
    return text === selected.map((row) => JSON.stringify(row) + "\n").join("");
  } catch {
    return false;
  }
};
