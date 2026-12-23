import type { AssistantMessage } from "@earendil-works/pi-ai";

type Failure = "network" | "permanent" | undefined;

// Match transient conditions across Chromium, Node and Undici. Other ERR_* codes
// include certificate, policy and configuration failures that retries cannot fix.
const networkCodes = [
  /^ERR_CONNECTION_(?:CLOSED|RESET|REFUSED|ABORTED|FAILED|TIMED_OUT)$/i,
  /^ERR_(?:NETWORK_CHANGED|NETWORK_IO_SUSPENDED|INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE)$/i,
  /^ERR_(?:NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|DNS_TIMED_OUT|DNS_SERVER_FAILED)$/i,
  /^ERR_(?:TIMED_OUT|EMPTY_RESPONSE|SOCKET_NOT_CONNECTED|SOCKET_CONNECTION_CLOSED|STREAM_PREMATURE_CLOSE)$/i,
  /^E(?:CONNRESET|CONNABORTED|CONNREFUSED|TIMEDOUT|PIPE|AI_AGAIN|NOTFOUND|NETDOWN|NETRESET|NETUNREACH|HOSTUNREACH)$/i,
  /^UND_ERR_(?:SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT)$/i,
];

const isNetworkCode = (code: string): boolean => networkCodes.some((pattern) => pattern.test(code));

const transportFailure =
  /fetch failed|network error|connection (?:error|closed|lost|reset|refused)|socket hang up|timed? out|\btimeout\b|stream disconnected|stream ended before/i;

// A failed response can end with a complete stream diagnostic and no machine code.
const streamInterruption =
  /^(?:error:\s*)?(?:(?:internal )?server error[.:]\s*)?(?:response )?stream (?:was )?(?:terminated|interrupted|disconnected|closed unexpectedly|ended prematurely)[.!]?$/i;

const permanentFailures = [
  /\b(?:401|403)\b|unauthorized|forbidden|authentication|invalid[ _-]?api[ _-]?key|permission[ _-]?denied/i,
  /quota|billing|insufficient[ _-]?(?:balance|credits?)|out of budget|safety|content[ _-]?filter/i,
  /cancelled|canceled|aborted|abort_err/i,
  /ERR_(?:CERT_|SSL_|TLS_|BLOCKED_BY_|(?:NETWORK_)?ACCESS_DENIED|PROXY_AUTH_REQUESTED)/i,
  /CERT_HAS_EXPIRED|SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE/i,
];

const classifyDetails = (parts: string[]): Failure => {
  const details = parts.join(" ");
  // A socket abort can be transient even though an aborted request must stay stopped.
  const reason = details.replace(/\b(?:ERR_CONNECTION_ABORTED|ECONNABORTED)\b/gi, "");
  if (permanentFailures.some((pattern) => pattern.test(reason))) return "permanent";
  if (
    transportFailure.test(details) ||
    parts.some((part) => streamInterruption.test(part.trim()))
  ) {
    return "network";
  }
  return details.match(/\b(?:E|UND_ERR_)\w+\b/gi)?.some(isNetworkCode) ? "network" : undefined;
};

// Only inspect a diagnostic, never ordinary draft text that might quote an error.
const classifyDiagnostic = (text: string): Failure => {
  let start = 0;
  for (const match of text.matchAll(/[.!?。！？\r\n][ \t]*(?=error:)/gi)) {
    start = match.index + match[0].length;
  }
  const diagnostic = text.slice(start);
  const bare = /^(?:net::)?(\w+)\.?$/i.exec(diagnostic)?.[1];
  if (bare && isNetworkCode(bare)) return "network";
  if (!/^error(?: code)?:/i.test(diagnostic)) return undefined;
  if (start > 0 && streamInterruption.test(diagnostic)) return "network";
  if (start > 0 || /error code:/i.test(diagnostic)) {
    const code = /error code:\s*(?:net::)?(\w+)\.?$/i.exec(diagnostic)?.[1];
    if (!code || !isNetworkCode(code)) return undefined;
  }
  return classifyDetails([diagnostic]);
};

export const classifyModelFailure = (message: AssistantMessage): Failure => {
  if (message.stopReason !== "error") return "permanent";
  const details = classifyDetails([message.rawStopReason ?? "", message.errorMessage ?? ""]);
  if (details || message.content.some((part) => part.type === "toolCall")) return details;
  const text = message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("")
    .trim();
  return classifyDiagnostic(text);
};

export const classifyTransportFailure = (failure: unknown): Failure => {
  const seen = new Set<object>();
  const details: string[] = [];
  let current = failure;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("name" in current) {
      if (current.name === "AbortError") return "permanent";
      if (current.name === "TimeoutError") details.push("timeout");
    }
    if ("code" in current && typeof current.code === "string") details.push(current.code);
    if ("message" in current && typeof current.message === "string") details.push(current.message);
    current = "cause" in current ? current.cause : undefined;
  }
  return classifyDetails(details);
};
