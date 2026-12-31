import { DiagnosticStore, type McpManager, type SkillManager } from "@loop/coding-agent";
import { diagnosticRoutes } from "./routes/diagnostics";
import type { createSchedules } from "./schedules";

import { mcpRoutes } from "./routes/mcp";
import { skillRoutes } from "./routes/skills";
import { libraryRoutes } from "./routes/library";
import { projectRoutes } from "./routes/projects";
import { sessionRoutes } from "./routes/sessions";
import { sessionImageRoutes } from "./routes/session-images";
import { projectChangesRoutes } from "./routes/project-changes";
import { projectFileRoutes } from "./routes/project-files";
import { sessionFileRoutes } from "./routes/session-files";
import { artifactRoutes } from "./routes/artifacts";
import { attachmentUploadRoutes } from "./routes/attachment-uploads";
import { providerRoutes } from "./routes/providers";
import { generalSettingsRoutes } from "./routes/settings";
import type { WebSettings } from "./settings/web-settings";
import type { ProviderSettings } from "./providers/provider-settings";
import type { SessionRegistry } from "./session-registry";
import type { VoiceService } from "./voice/voice-service";
import { voiceRoutes } from "./voice/voice-routes";
import type { BusinessHandler } from "./http/business-context";
import { localContext } from "./http/business-context";

export const createBusinessRouter = (
  registry: SessionRegistry,
  providers?: ProviderSettings,
  webSettings?: WebSettings,
  mcp?: McpManager,
  skills?: SkillManager,
  voice?: VoiceService,
  schedules?: ReturnType<typeof createSchedules>,
) => {
  const store = new DiagnosticStore(registry.loop?.agentDir);
  const startup = store.maintain();
  const voiceRoute = voice && voiceRoutes(voice, store);
  const routes = [
    diagnosticRoutes(store),
    mcp && mcpRoutes(mcp),
    skills && skillRoutes(skills, registry),
    webSettings && generalSettingsRoutes(webSettings),
    providers && providerRoutes(registry, providers),
    libraryRoutes(registry, store),
    projectRoutes(registry),
    sessionImageRoutes(registry),
    sessionFileRoutes(registry),
    projectChangesRoutes(registry),
    projectFileRoutes(registry),
    artifactRoutes(registry),
    attachmentUploadRoutes(registry),
    sessionRoutes(registry),
  ];
  const handle: BusinessHandler = async (request, context = localContext): Promise<Response> => {
    const url = new URL(request.url);
    if (!context.remote) {
      // Check client trace IDs against restored history only for tracked imports and retries.
      if (request.headers.has("x-loop-trace") && url.pathname.startsWith("/api/knowledge")) {
        await startup;
      }
      const response = await schedules?.route(request, url);
      if (response) return response;
    }
    const voiceResponse = await voiceRoute?.route(request, url, context);
    if (voiceResponse) return voiceResponse;
    for (const route of routes) {
      const response = await route?.(request, url, context);
      if (response) return response;
    }
    return Response.json({ code: "not_found" }, { status: 404 });
  };
  return Object.assign(handle, {
    voiceBusy: () => voiceRoute?.busy() ?? false,
    closeVoiceRoutes: async () => {
      await voiceRoute?.close();
      await store.close();
    },
  });
};
