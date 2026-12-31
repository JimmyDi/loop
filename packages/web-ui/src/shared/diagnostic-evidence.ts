import type { DiagnosticRecord } from "@loop/coding-agent";

export const evidenceRows = (row: Partial<DiagnosticRecord>) => {
  const rows: [string, string][] = [];
  const r = row.resources;
  for (const [label, value] of Object.entries({
    "Parent trace ID": row.parentTraceId,
    "Process RSS (MiB)": r?.rssMiB,
    "Heap used (MiB)": r?.heapUsedMiB,
    "Free memory (MiB)": r?.freeMemoryMiB,
    "Disk free (MiB)": r?.diskFreeMiB,
    "Disk sampled":
      r?.diskSampledAt === undefined ? undefined : new Date(r.diskSampledAt).toISOString(),
    "PDF step": row.pdfStep,
    "Average speed (B/s)": row.transfer?.bytesPerSecond,
    "Idle (ms)": row.transfer?.stalledMs,
  }))
    if (value !== undefined) rows.push([label, String(value)]);
  for (const [key, ms] of Object.entries(row.pdfTimings ?? {}))
    rows.push(["PDF " + key, ms + " ms"]);
  row.exceptions?.forEach((error, index) => {
    const id = String(index + 1);
    const parent = error.parent === undefined ? "" : " (cause of #" + (error.parent + 1) + ")";
    rows.push([
      "Error #" + id,
      [error.name + parent, error.code, error.message].filter(Boolean).join(" · "),
    ]);
    if (error.stack.length) rows.push(["Stack #" + id, error.stack.join("\n")]);
  });
  row.transfer?.timeline?.forEach((item, index) => {
    const parts = [new Date(item.at).toISOString(), item.kind, item.received + " B"];
    if (item.phase) parts.push(item.phase);
    if (item.status) parts.push("HTTP " + item.status);
    if (item.reason) parts.push(item.reason);
    for (const [label, ms] of Object.entries({
      DNS: item.dnsMs,
      TCP: item.connectMs,
      TLS: item.tlsMs,
      Headers: item.responseMs,
      Total: item.elapsedMs,
      Wait: item.delayMs,
    }))
      if (ms !== undefined) parts.push(label + " " + ms + " ms");
    rows.push(["Transfer #" + (index + 1), parts.join(" · ")]);
  });
  return rows;
};
