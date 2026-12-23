import type { BrowserHost } from "../browser-host";
import { readBody } from "../http/input";
import { HttpError } from "../http/errors";

const viewerHtml = (mode: "watch" | "control") =>
  [
    "<!doctype html><html><head><meta charset='utf-8'><title>Sandbox Desktop</title>",
    "<style>html,body,#screen{margin:0;width:100%;height:100%;overflow:hidden;background:#111;}</style>",
    "</head><body><div id='screen'></div><script type='module'>",
    "import RFB from './assets/core/rfb.js';",
    `const mode = ${JSON.stringify(mode)};`,
    "const base = location.pathname.replace(/\\/viewer$/, '/stream') + '?mode=' + mode;",
    "const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';",
    "const rfb = new RFB(document.getElementById('screen'), proto + location.host + base);",
    "if (mode === 'watch') { rfb.qualityLevel = 4; rfb.compressionLevel = 2; }",
    "rfb.scaleViewport = true;",
    "rfb.resizeSession = false;",
    "rfb.viewOnly = mode === 'watch';",
    "const notify = (type, detail) => window.parent?.postMessage({ source: 'loop-sandbox-desktop', type, detail }, location.origin);",
    "rfb.addEventListener('connect', () => notify('connected', { mode }));",
    "rfb.addEventListener('disconnect', (event) => notify('disconnected', { clean: Boolean(event.detail?.clean), mode }));",
    "rfb.addEventListener('securityfailure', () => notify('error', { reason: 'security' }));",
    "</script></body></html>",
  ].join("");

const viewerHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; frame-ancestors 'self'",
};

export const sandboxDesktopRoutes =
  (host: BrowserHost) =>
  async (request: Request, url: URL): Promise<Response | undefined> => {
    const match =
      /^\/api\/sandbox-desktop\/([A-Za-z0-9_-]{1,128})\/(status|resize|takeover|release|viewer|assets\/(.+))$/.exec(
        url.pathname,
      );
    if (!match) return;
    const desktop = host.sandboxDesktop;
    if (!desktop) throw new HttpError(404, "sandbox_desktop_unavailable");
    const [, sessionId, action, assetPath] = match;
    if (action === "status") {
      if (request.method !== "GET") throw new HttpError(405, "method_not_allowed");
      const current = await desktop.status(sessionId!);
      if (!current) throw new HttpError(404, "sandbox_desktop_not_found");
      return Response.json(current);
    }
    if (action === "resize") {
      if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
      const { width, height, theme } = await readBody(request, 256);
      if (
        (theme !== undefined && theme !== "dark" && theme !== "light") ||
        typeof width !== "number" ||
        typeof height !== "number" ||
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width < 800 ||
        width > 1920 ||
        height < 480 ||
        height > 1920
      ) {
        throw new HttpError(400, "invalid_desktop_size");
      }
      const status = (await desktop.resize?.(sessionId!, width, height, theme)) ?? "unavailable";
      return Response.json({ status });
    }
    if (action === "takeover") {
      if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
      return Response.json(await desktop.takeControl(sessionId!));
    }
    if (action === "release") {
      if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
      return Response.json(await desktop.releaseControl(sessionId!));
    }
    if (action === "viewer") {
      if (request.method !== "GET") throw new HttpError(405, "method_not_allowed");
      const mode = url.searchParams.get("mode") === "control" ? "control" : "watch";
      const current = await desktop.status(sessionId!);
      if (!current || current.state !== "running")
        throw new HttpError(409, "sandbox_desktop_not_running");
      return new Response(viewerHtml(mode), { status: 200, headers: viewerHeaders });
    }
    if (assetPath) {
      if (request.method !== "GET") throw new HttpError(405, "method_not_allowed");
      const asset = await desktop.proxyAsset(sessionId!, assetPath);
      return new Response(Buffer.from(asset.body), {
        status: asset.status,
        headers: {
          "Content-Type": asset.contentType,
          "Cache-Control":
            asset.status === 200 && assetPath.endsWith(".js") ? "private, max-age=300" : "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    return undefined;
  };
