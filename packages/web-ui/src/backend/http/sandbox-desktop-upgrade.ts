import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";

import type { SandboxDesktopHost } from "../browser-host";
import { HttpError } from "./errors";
import { upgradeRequest } from "./voice-upgrade";

const STREAM_PATH = /^\/api\/sandbox-desktop\/([A-Za-z0-9_-]{1,128})\/stream$/;

export const attachSandboxDesktopUpgrade = (
  server: Server,
  authorize: (request: Request) => void,
  desktop: SandboxDesktopHost,
) => {
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 4 * 1024 * 1024,
    perMessageDeflate: false,
  });

  const upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const rawUrl = request.url ?? "";
    const parsed = new URL(rawUrl, "http://" + (request.headers.host ?? "localhost"));
    const match = STREAM_PATH.exec(parsed.pathname);
    if (!match) return;
    const sessionId = match[1]!;
    const mode = parsed.searchParams.get("mode") === "control" ? "control" : "watch";
    try {
      authorize(upgradeRequest(request));
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 403;
      socket.end(
        "HTTP/1.1 " + status + " Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
        () => socket.destroy(),
      );
      return;
    }

    sockets.handleUpgrade(request, socket, head, (client) => {
      void bridge(client, desktop, sessionId, mode);
    });
  };

  server.on("upgrade", upgrade);
  return () => {
    server.off("upgrade", upgrade);
    for (const client of sockets.clients) client.terminate();
    sockets.close();
  };
};

const bridge = async (
  client: WebSocket,
  desktop: SandboxDesktopHost,
  sessionId: string,
  mode: "watch" | "control",
) => {
  let upstream: WebSocket | undefined;
  const closeBoth = (code = 1000) => {
    if (client.readyState === WebSocket.OPEN) client.close(code);
    if (upstream && upstream.readyState === WebSocket.OPEN) upstream.close();
  };
  try {
    const target = await desktop.openStream(sessionId, mode);
    if (client.readyState !== WebSocket.OPEN) return;
    const pending: Buffer[] = [];
    let ready = false;

    client.on("message", (data) => {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
      if (ready && upstream?.readyState === WebSocket.OPEN) upstream.send(buf);
      else if (pending.length < 32) pending.push(buf);
    });

    const source = new WebSocket(target.upstreamUrl, ["binary"], {
      perMessageDeflate: false,
      maxPayload: 4 * 1024 * 1024,
    });
    upstream = source;
    upstream.on("open", () => {
      upstream?.send(JSON.stringify(target.authPayload));
      ready = true;
      for (const frame of pending.splice(0)) upstream?.send(frame);
    });
    upstream.on("message", (data, isBinary) => {
      if (client.readyState !== WebSocket.OPEN) return;
      // RFB updates are incremental. Pause the producer instead of dropping frames.
      client.send(data, { binary: isBinary }, (error) => {
        if (error) return closeBoth(1011);
        if (source.isPaused && client.bufferedAmount < 128 * 1024) source.resume();
      });
      if (client.bufferedAmount >= 512 * 1024) source.pause();
    });
    upstream.on("close", () => closeBoth(1000));
    upstream.on("error", () => closeBoth(1011));
    client.on("close", () => {
      if (upstream && upstream.readyState !== WebSocket.CLOSED) upstream.close();
    });
    client.on("error", () => {
      if (upstream && upstream.readyState !== WebSocket.CLOSED) upstream.terminate();
    });
  } catch {
    if (client.readyState === WebSocket.OPEN) client.close(1011, "sandbox_desktop_unavailable");
  }
};
