import { withRequestTimeout } from "./request-timeout";
import type { Diagnostic } from "../../shared/diagnostics";
import { checkRemoteSession, remoteCsrfHeaders } from "./remote-session";

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly diagnostic?: Diagnostic,
  ) {
    super(message);
  }
}

const request = async <T>(path: string, init: RequestInit, recheckSession: boolean): Promise<T> => {
  const response = await fetch("/api" + path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...remoteCsrfHeaders(init?.method),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    if (recheckSession && (response.status === 401 || response.status === 403))
      checkRemoteSession();
    const body = await response.json().catch(() => ({}));

    throw new ApiError(
      body.code ?? "operation_failed",
      body.message ?? response.statusText,
      response.status,
      body.diagnostic,
    );
  }

  return response.status === 204 ? (undefined as T) : response.json();
};

const defaultTimeoutMs = 30_000;

type RequestPolicy = {
  writeTimeoutMs?: number;
  recheckSession?: boolean;
};

export const createApiClient = ({ writeTimeoutMs, recheckSession = true }: RequestPolicy = {}) => {
  const send = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const read = ["GET", "HEAD"].includes(init.method?.toUpperCase() ?? "GET");
    const timeoutMs = read ? defaultTimeoutMs : writeTimeoutMs;
    if (timeoutMs === undefined) return request<T>(path, init, recheckSession);
    return withRequestTimeout(
      (signal) => request<T>(path, { ...init, signal }, recheckSession),
      timeoutMs,
      init.signal,
    );
  };

  const command = <T>(path: string, body?: unknown, method = "POST") =>
    send<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return { request: send, command };
};

export const { request: api, command } = createApiClient();

export const { command: timedCommand } = createApiClient({ writeTimeoutMs: defaultTimeoutMs });

export const remoteApi = createApiClient({
  writeTimeoutMs: defaultTimeoutMs,
  recheckSession: false,
});
