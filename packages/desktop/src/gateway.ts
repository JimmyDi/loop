import { createServer, request as httpRequest } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { once } from "node:events";

export type UpdateState = { phase: string; version?: string; message?: string; progress?: number };

export const createGateway = async (options: {
  backend: string | (() => string | undefined);
  frontend?: string;
  pendingReads?: () => Promise<void> | undefined;
  token: string;
  port: number;
  assets?: string;
  state: () => UpdateState;
  action?: (action: "stop" | `update:${string}`) => void;
  development?: {
    nativeAction: (mode: "now" | "idle" | "dismiss", revision: number, tasks: number) => boolean;
    updateNow: (revision: number, tasks: number) => boolean;
  };
}) => {
  const target = (path: string) => {
    const backend = typeof options.backend === "function" ? options.backend() : options.backend;
    const address = options.frontend && !path.startsWith("/api/") ? options.frontend : backend;
    return address ? new URL(address) : undefined;
  };
  const equal = (value: string) => {
    const actual = Buffer.from(value);
    const expected = Buffer.from(options.token);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  };
  const authenticated = (cookie = "") =>
    cookie
      .split(";")
      .some(
        (value) =>
          value.trim().startsWith("loop_desktop=") &&
          equal(value.trim().slice("loop_desktop=".length)),
      );
  const server = createServer(async (incoming, response) => {
    try {
      const host = "127.0.0.1:" + (server.address() as { port: number }).port;
      const origin = "http://" + host;
      if (
        incoming.headers.host !== host ||
        (incoming.headers.origin && incoming.headers.origin !== origin) ||
        incoming.headers["sec-fetch-site"] === "cross-site"
      ) {
        response.writeHead(403).end();
        return;
      }
      const url = new URL(incoming.url ?? "/", origin);
      if (url.origin !== origin) {
        response.writeHead(403).end();
        return;
      }
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Referrer-Policy", "no-referrer");
      if (url.pathname === "/__desktop/bootstrap" && equal(url.searchParams.get("token") ?? "")) {
        response.setHeader(
          "Set-Cookie",
          "loop_desktop=" + options.token + "; HttpOnly; SameSite=Strict; Path=/",
        );
        response.writeHead(303, { Location: "/" }).end();
        return;
      }
      if (!authenticated(incoming.headers.cookie)) {
        response.writeHead(401).end();
        return;
      }
      if (url.pathname.startsWith("/__desktop/")) {
        if (url.pathname === "/__desktop/state" && incoming.method === "GET") {
          response
            .writeHead(200, { "Content-Type": "application/json" })
            .end(JSON.stringify(options.state()));
        } else if (
          options.development &&
          (url.pathname === "/__desktop/native" || url.pathname === "/__desktop/stop") &&
          incoming.method === "POST"
        ) {
          const mode = url.pathname === "/__desktop/stop" ? "now" : url.searchParams.get("mode");
          const revision = Number(url.searchParams.get("revision") ?? NaN);
          const tasks = Number(url.searchParams.get("tasks") ?? NaN);
          if (
            (mode !== "now" && mode !== "idle" && mode !== "dismiss") ||
            !Number.isSafeInteger(revision) ||
            revision < 1 ||
            !Number.isSafeInteger(tasks) ||
            tasks < 0
          ) {
            response.writeHead(400).end();
            return;
          }
          const accepted =
            url.pathname === "/__desktop/stop"
              ? options.development.updateNow(revision, tasks)
              : options.development.nativeAction(mode, revision, tasks);
          response.writeHead(accepted ? 202 : 409).end();
        } else if (
          options.action &&
          url.pathname === "/__desktop/update" &&
          incoming.method === "POST"
        ) {
          const state = options.state();
          if (
            state.phase !== "available" ||
            !state.version ||
            state.version !== url.searchParams.get("version")
          ) {
            response.writeHead(409).end();
            return;
          }
          options.action(`update:${state.version}`);
          response.writeHead(202).end();
        } else if (
          options.action &&
          url.pathname === "/__desktop/stop" &&
          incoming.method === "POST"
        ) {
          options.action("stop");
          response.writeHead(202).end();
        } else if (
          options.assets &&
          ["/__desktop/client.js", "/__desktop/client.css"].includes(url.pathname) &&
          incoming.method === "GET"
        ) {
          const css = url.pathname.endsWith("css");
          response.writeHead(200, { "Content-Type": css ? "text/css" : "text/javascript" });
          response.end(await readFile(join(options.assets, css ? "client.css" : "client.js")));
        } else response.writeHead(404).end();
        return;
      }
      if (incoming.method === "GET" && url.pathname.startsWith("/api/")) {
        const pending = options.pendingReads?.();
        if (pending) await pending;
        if (response.destroyed) return;
      }
      const backend = target(url.pathname);
      if (!backend) {
        response.writeHead(503, { "Retry-After": "1" }).end();
        return;
      }
      const headers = {
        ...incoming.headers,
        host: backend.host,
        origin: backend.origin,
        "x-loop-desktop": options.token,
      };
      delete headers.cookie;
      if (
        incoming.headers.origin === origin &&
        (incoming.method === "POST" || incoming.method === "DELETE") &&
        (url.pathname === "/api/remote-access" || url.pathname.startsWith("/api/remote-access/"))
      ) {
        const controls = (incoming.headers.cookie ?? "")
          .split(";")
          .map((item) => item.trim())
          .filter((item) => item.startsWith("loop_remote_control="));
        if (controls.length === 1) headers.cookie = controls[0]!;
      }
      const upstream = httpRequest(
        new URL(url.pathname + url.search, backend.origin),
        {
          method: incoming.method,
          headers,
        },
        (result) => {
          response.writeHead(result.statusCode ?? 502, result.headers);
          result.pipe(response);
          response.on("close", () => result.destroy());
        },
      );
      upstream.on("error", () => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
      incoming.pipe(upstream);
    } catch {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    }
  });
  server.on("upgrade", (incoming, socket, head) => {
    const host = "127.0.0.1:" + (server.address() as { port: number }).port;
    const origin = "http://" + host;
    const url = URL.parse(incoming.url ?? "/", origin);
    if (
      !url ||
      incoming.headers.host !== host ||
      incoming.headers.origin !== origin ||
      url.origin !== origin ||
      !authenticated(incoming.headers.cookie)
    ) {
      socket.destroy();
      return;
    }
    const backend = target(url.pathname);
    if (!backend) {
      socket.destroy();
      return;
    }
    const upstream = httpRequest(new URL(url.pathname + url.search, backend.origin), {
      headers: {
        ...incoming.headers,
        cookie: "",
        host: backend.host,
        origin: backend.origin,
        "x-loop-desktop": options.token,
      },
    });
    upstream.on("upgrade", (result, peer, extra) => {
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          Object.entries(result.headers)
            .map(([key, value]) => key + ": " + value)
            .join("\r\n") +
          "\r\n\r\n",
      );
      if (head.length) peer.write(head);
      if (extra.length) socket.write(extra);
      socket.pipe(peer).pipe(socket);
      socket.on("error", () => peer.destroy());
      peer.on("error", () => socket.destroy());
      socket.on("close", () => peer.destroy());
      peer.on("close", () => socket.destroy());
    });
    upstream.on("error", () => socket.destroy());
    upstream.on("response", (response) => {
      response.resume();
      socket.destroy();
    });
    upstream.end();
  });
  server.listen(options.port, "127.0.0.1");
  await once(server, "listening");
  return server;
};
