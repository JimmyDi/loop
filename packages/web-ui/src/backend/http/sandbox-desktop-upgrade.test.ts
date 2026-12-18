import { createServer } from "node:http";
import { once } from "node:events";
import { expect, test, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";

import { attachSandboxDesktopUpgrade } from "./sandbox-desktop-upgrade";

test("attachSandboxDesktopUpgrade authenticates upstream first frame and relays binary frames", async () => {
  const upstreamWss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(upstreamWss, "listening");
  const upstreamPort = (upstreamWss.address() as { port: number }).port;

  let firstFrame: unknown;
  upstreamWss.on("connection", (ws) => {
    let sawAuth = false;
    ws.on("message", (data, isBinary) => {
      if (!sawAuth && !isBinary) {
        sawAuth = true;
        firstFrame = JSON.parse(data.toString());
        ws.send(Buffer.from("RFB 003.008\n"));
        return;
      }
      ws.send(Buffer.concat([Buffer.from("echo:"), Buffer.from(data as Buffer)]));
    });
  });

  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;

  const openStream = vi.fn(async (_sessionId: string, mode: "watch" | "control") => ({
    upstreamUrl: `ws://127.0.0.1:${upstreamPort}/echo/computers/sb-1/desktop-stream`,
    authPayload: { token: "synthetic-token", mode },
  }));
  const detach = attachSandboxDesktopUpgrade(server, () => {}, {
    status: vi.fn(),
    takeControl: vi.fn(),
    releaseControl: vi.fn(),
    proxyAsset: vi.fn(),
    openStream,
  });

  try {
    const client = new WebSocket(
      `ws://127.0.0.1:${port}/api/sandbox-desktop/chat-1/stream?mode=watch`,
      ["binary"],
    );
    await once(client, "open");
    const [handshake] = await once(client, "message");
    expect(Buffer.from(handshake as Buffer).toString()).toBe("RFB 003.008\n");
    expect(firstFrame).toEqual({ token: "synthetic-token", mode: "watch" });

    // Simulate a slow viewer, then drain the send queue on its write callback.
    const queued = vi
      .spyOn(WebSocket.prototype, "bufferedAmount", "get")
      .mockReturnValueOnce(600 * 1024)
      .mockReturnValue(0);
    const pause = vi.spyOn(WebSocket.prototype, "pause");
    const resume = vi.spyOn(WebSocket.prototype, "resume");
    client.send(Buffer.from("ping"));
    const [reply] = await once(client, "message");
    expect(Buffer.from(reply as Buffer).toString()).toBe("echo:ping");
    expect(pause).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledOnce();
    expect(queued).toHaveBeenCalledTimes(2);
    client.close();
  } finally {
    vi.restoreAllMocks();
    detach();
    server.close();
    upstreamWss.close();
  }
});
