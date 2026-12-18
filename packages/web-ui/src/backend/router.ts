import type { McpManager, SkillManager } from "@loop/coding-agent";

import { errorResponse } from "./http/errors";
import { assertLocalRequest } from "./http/local-request";
import type { WebSettings } from "./settings/web-settings";
import type { ProviderSettings } from "./providers/provider-settings";
import type { SessionRegistry } from "./session-registry";
import type { RemoteAccessController } from "./remote-access/controller";
import { remoteAccessRoutes } from "./routes/remote-access";
import { createBusinessRouter } from "./business-router";
import type { RemoteDevices } from "./remote-access/remote-devices";
import type { VoiceService } from "./voice/voice-service";
import type { BusinessHandler } from "./http/business-context";
import type { BrowserHost } from "./browser-host";
import { browserControlRoutes } from "./routes/browser-control";
import { browserSettingsRoutes } from "./routes/browser-settings";
import { sandboxDesktopRoutes } from "./routes/sandbox-desktop";

export const createRouter = (
  registry: SessionRegistry,
  providers?: ProviderSettings,
  webSettings?: WebSettings,
  mcp?: McpManager,
  skills?: SkillManager,
  remoteAccess?: RemoteAccessController,
  devices?: RemoteDevices,
  voice?: VoiceService,
  businessOverride?: BusinessHandler,
  browserHost?: BrowserHost,
) => {
  const business =
    businessOverride ?? createBusinessRouter(registry, providers, webSettings, mcp, skills, voice);
  const remote = remoteAccess && remoteAccessRoutes(remoteAccess, devices);
  const control = browserHost && browserControlRoutes(browserHost);
  const browser = browserHost && browserSettingsRoutes(browserHost, registry);
  const sandboxDesktop = browserHost && sandboxDesktopRoutes(browserHost);

  return async (request: Request): Promise<Response> => {
    try {
      assertLocalRequest(request);

      const url = new URL(request.url);
      const response =
        url.pathname === "/api/remote-session" && request.method === "GET"
          ? Response.json({ mode: "local" })
          : ((await control?.(request, url)) ??
            (await browser?.(request, url)) ??
            (await sandboxDesktop?.(request, url)) ??
            (await remote?.(request, url)) ??
            (await business(request)));

      if (
        !url.pathname.startsWith("/api/sandbox-desktop/") ||
        response.headers.get("Cache-Control") !== "private, max-age=300"
      ) {
        response.headers.set("Cache-Control", "no-store");
      }

      return response;
    } catch (error) {
      return errorResponse(error);
    }
  };
};
