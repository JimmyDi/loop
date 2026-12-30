import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir, McpManager, SkillManager, VoiceResourceManager } from "@loop/coding-agent";

import { createSchedules } from "./schedules";
import { createLoopBridge } from "./loop";
import { ProjectStore } from "./projects/project-store";
import { createRouter } from "./router";
import { SessionRegistry } from "./session-registry";
import { ProviderSettings } from "./providers/provider-settings";
import { WebSettings } from "./settings/web-settings";
import { createHttpServer, listen } from "./http/node-server";
import { staticResponse } from "./http/static-files";
import { createDevelopmentFrontend, developmentResponse } from "./http/development-frontend";
import { createRemoteAccess } from "./remote-access/create-remote-access";
import { createBusinessRouter } from "./business-router";
import { DeviceStore } from "./remote-access/device-store";
import { RemoteDevices } from "./remote-access/remote-devices";
import { startRemoteIngress } from "./remote-access/remote-ingress";
import { VoiceService } from "./voice/voice-service";
import { attachVoiceUpgrade } from "./http/voice-upgrade";
import { attachSandboxDesktopUpgrade } from "./http/sandbox-desktop-upgrade";
import { assertLocalRequest } from "./http/local-request";
import { localContext } from "./http/business-context";
import { MaintenanceCoordinator } from "./server-maintenance";
import type { ServerMaintenance } from "./server-maintenance";
import type { BusinessHandler } from "./http/business-context";

import type { BrowserTransport } from "./browser-transport";
import type { BrowserHost } from "./browser-host";

export type ServerOptions = {
  development?: boolean;
  browser?: BrowserTransport;
  browserHost?: BrowserHost;
  assetsDir?: string;
  onMaintenance?: (maintenance: ServerMaintenance) => void;
  authorize?: (request: Request) => boolean;
};

export const startServer = async (port = 3080, options: ServerOptions = {}) => {
  const agentDir = getAgentDir();
  const devices = new RemoteDevices(
    new DeviceStore(join(agentDir, "web-ui", "remote-access", "devices.json")),
  );
  await devices.load();
  const projects = new ProjectStore(join(agentDir, "web-ui", "projects.json"));
  const providers = new ProviderSettings(join(agentDir, "web-ui", "provider.json"));
  const settings = new WebSettings(agentDir);
  const mcp = new McpManager(join(agentDir, "mcp.json"));
  const skills = new SkillManager(agentDir);
  skills.view(agentDir);
  const registry = new SessionRegistry(
    projects,
    createLoopBridge(
      agentDir,
      providers,
      settings,
      mcp,
      skills,
      options.browser,
      options.browserHost,
    ),
  );
  const assetsDir =
    options.assetsDir ??
    fileURLToPath(new URL(options.development ? "../../dist/web/" : "./web/", import.meta.url));
  const voice = new VoiceService(new VoiceResourceManager(agentDir), registry);
  const unsubscribeInvalidation = devices.subscribeInvalidation(voice.revoke);
  const schedules = createSchedules(agentDir, registry, (): boolean => maintenance.accepting);
  const routes = createBusinessRouter(registry, providers, settings, mcp, skills, voice, schedules);
  const maintenance = new MaintenanceCoordinator(
    () => registry.activeSessions(),
    () => routes.voiceBusy() || schedules.busy,
    async () => {
      await Promise.all([voice.stopActive(), schedules.stopRun()]);
    },
  );
  const handle: BusinessHandler = options.onMaintenance
    ? (request, context) => maintenance.request(() => routes(request, context))
    : routes;
  const business = Object.assign(handle, { closeVoiceRoutes: routes.closeVoiceRoutes });
  const remoteAccess = await createRemoteAccess(agentDir, (port) =>
    startRemoteIngress(devices, business, assetsDir, port, undefined, voice.connect),
  );
  const route = createRouter(
    registry,
    providers,
    settings,
    mcp,
    skills,
    remoteAccess,
    devices,
    voice,
    business,
    options.browserHost,
  );
  const server = createHttpServer((request) =>
    options.authorize && !options.authorize(request)
      ? Promise.resolve(new Response(null, { status: 401 }))
      : new URL(request.url).pathname.startsWith("/api/")
        ? route(request)
        : options.development
          ? developmentResponse(request, assetsDir)
          : staticResponse(request, assetsDir),
  );
  const authorizeUpgrade = (request: Request) => {
    if (options.authorize && !options.authorize(request)) throw new Error("unauthorized");
    assertLocalRequest(request);
    if (request.headers.get("origin") !== new URL(request.url).origin)
      throw new Error("invalid_origin");
    return localContext;
  };
  const closeVoice = attachVoiceUpgrade(server, authorizeUpgrade, voice.connect, undefined, {
    allowVite: options.development,
  });
  const closeSandboxDesktop = options.browserHost?.sandboxDesktop
    ? attachSandboxDesktopUpgrade(server, authorizeUpgrade, options.browserHost.sandboxDesktop)
    : undefined;
  let frontend: Awaited<ReturnType<typeof createDevelopmentFrontend>> | undefined;
  try {
    if (options.development) {
      frontend = await createDevelopmentFrontend(server);
    }
    const url = await listen(server, port);
    await schedules.start();
    options.onMaintenance?.(maintenance);
    return {
      url: url.href,
      terminalDirectory: (sessionId: string) =>
        maintenance.request(async () => {
          const { workspaceId } = await registry.get(sessionId);
          if (workspaceId === null) throw new Error("A project session is required");
          return registry.withProject(workspaceId, async (project) => {
            if (!project.accessible) throw new Error("Project directory is unavailable");
            return project.cwd;
          });
        }),
      async close() {
        await schedules.close();
        closeSandboxDesktop?.();
        closeVoice();
        unsubscribeInvalidation();
        await business.closeVoiceRoutes();
        await voice.close();
        try {
          await remoteAccess.close();
          await registry.close();
        } finally {
          await options.browserHost?.shutdown();
          await mcp.close();
          await skills.close();
          await frontend?.close();
          await new Promise<void>((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
            server.closeAllConnections();
          });
        }
      },
    };
  } catch (error) {
    await schedules.close();
    closeSandboxDesktop?.();
    closeVoice();
    unsubscribeInvalidation();
    await business.closeVoiceRoutes();
    await voice.close();
    await remoteAccess.close();
    await mcp.close();
    await skills.close();
    await frontend?.close();
    await registry.close();
    await options.browserHost?.shutdown();
    server.closeAllConnections();
    server.close();
    throw error;
  }
};
