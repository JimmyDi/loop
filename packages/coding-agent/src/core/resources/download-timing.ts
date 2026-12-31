import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import type { Socket } from "node:net";

export type DownloadEvent = {
  kind: "request" | "headers" | "retry" | "error";
  phase?: "dns" | "connect" | "tls" | "response" | "body";
  reason?: string;
  status?: number;
  delayMs?: number;
  dnsMs?: number;
  connectMs?: number;
  tlsMs?: number;
  responseMs?: number;
  elapsedMs?: number;
};

export const transferEvents = new AsyncLocalStorage<(event: DownloadEvent) => void>();
const sockets = channel("net.client.socket");
const requests = new AsyncLocalStorage<symbol>();

// Observe sockets created by this fetch only. Pooled requests may have no socket events.
export const timedRequest = async (send: () => Promise<Response>) => {
  const emit = transferEvents.getStore();
  if (!emit) return send();
  const id = Symbol();
  const started = Date.now();
  let mark = started;
  let phase: Exclude<DownloadEvent["phase"], "body" | undefined> = "response";
  const timings: DownloadEvent = { kind: "headers" };
  let socket: Socket | undefined;
  const lap = () => {
    const now = Date.now();
    const delta = Math.max(0, now - mark);
    mark = now;
    return delta;
  };
  const lookup = (error?: Error | null) => {
    timings.dnsMs = lap();
    if (!error) phase = "connect";
  };
  const connect = () => {
    timings.connectMs = lap();
    phase = "tls";
  };
  const secure = () => {
    timings.tlsMs = lap();
    phase = "response";
  };
  const observe = (data: unknown) => {
    if (requests.getStore() !== id || socket) return;
    const candidate = (data as { socket?: Socket })?.socket;
    if (!candidate?.once) return;
    socket = candidate;
    phase = "dns";
    mark = Date.now();
    socket.once("lookup", lookup);
    socket.once("connect", connect);
    socket.once("secureConnect", secure);
  };
  emit({ kind: "request" });
  sockets.subscribe(observe);
  try {
    const response = await requests.run(id, send);
    emit({
      ...timings,
      status: response.status,
      responseMs: lap(),
      elapsedMs: Math.max(0, Date.now() - started),
    });
    return response;
  } catch (error) {
    const metric = (
      { dns: "dnsMs", connect: "connectMs", tls: "tlsMs", response: "responseMs" } as const
    )[phase];
    timings[metric] ??= lap();
    emit({ ...timings, kind: "error", phase, elapsedMs: Math.max(0, Date.now() - started) });
    throw error;
  } finally {
    sockets.unsubscribe(observe);
    socket?.off("lookup", lookup);
    socket?.off("connect", connect);
    socket?.off("secureConnect", secure);
  }
};
