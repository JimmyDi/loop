import { mkdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  createAgentSession,
  getSessionDir,
  getTraceDir,
  KnowledgeLibrary,
  SessionArchive,
  SessionManager,
  SettingsManager,
} from "@loop/coding-agent";
import type { AgentSession, ModelRuntime, McpManager, SkillManager } from "@loop/coding-agent";

import type { Project } from "../shared/protocol";
import { timelinePreviews } from "../shared/timeline-navigation";
import { ProviderSettings } from "./providers/provider-settings";
import { WebSettings } from "./settings/web-settings";
import { openUiDocsTool } from "./openui-prompt";
import { HttpError } from "./http/errors";
import { createBrowserReview } from "./browser-review";
import { createBrowserTool } from "./browser-tools";
import { createArtifactTool } from "./artifact-tool";
import type { BrowserTransport } from "./browser-transport";
import type { BrowserHost } from "./browser-host";
import type { LoopBridge } from "./loop-types";
export type { LoopBridge, SessionPort } from "./loop-types";

export const createLoopBridge = (
  agentDir: string,
  providers = new ProviderSettings(join(agentDir, "web-ui", "provider.json")),
  settings = new WebSettings(agentDir),
  mcpManager?: McpManager,
  skillManager?: SkillManager,
  browser?: BrowserTransport,
  browserHost?: BrowserHost,
): LoopBridge => {
  let runtime: Promise<ModelRuntime> | undefined;
  const archives = new Map<string, SessionArchive>();
  const cwdFor = (project: Project) => (project.id === "global" ? undefined : project.cwd);
  const directoryFor = (project: Project) =>
    project.id === "global"
      ? join(agentDir, "sessions", "global")
      : getSessionDir(project.cwd, agentDir);
  const listFor = (project: Project, filter?: "pinned" | "pinned-or-unread") =>
    SessionManager.list(cwdFor(project), directoryFor(project), filter);
  const standaloneRoot = join(dirname(agentDir), basename(agentDir) + "-workspaces");
  const archiveFor = (project: Project): SessionArchive => {
    const directory = directoryFor(project);
    let archive = archives.get(directory);
    if (!archive) {
      archive = new SessionArchive(
        directory,
        project.id === "global"
          ? join(agentDir, "traces", "global")
          : getTraceDir(project.cwd, agentDir),
      );
      archives.set(directory, archive);
    }
    return archive;
  };
  const getRuntime = () =>
    (runtime ??= providers.runtime().catch((error) => {
      runtime = undefined;
      throw error;
    }));

  return {
    agentDir,
    standaloneProject: async () => ({ id: "global", name: "Chats", cwd: standaloneRoot }),
    models: () => providers.models(),
    deleteSessions: async (project, ids, archivedOnly) => {
      await archiveFor(project).delete(cwdFor(project), ids, { archivedOnly });
      const library = new KnowledgeLibrary(agentDir);
      for (const id of ids) library.removeSources(id);
      if (browserHost) await Promise.all(ids.map((id) => browserHost.closeSession(id, true)));
    },
    archive: async (project, ids, archived) => {
      const records = await listFor(project);
      if (ids.some((id) => !records.some((record) => record.id === id)))
        throw new HttpError(404, "session_not_found");
      await archiveFor(project).set(ids, archived);
    },
    list: async (project, filter) => {
      const archived = await archiveFor(project).list();
      return (await listFor(project, filter)).map(
        ({
          id,
          createdAt,
          updatedAt,
          messageCount,
          userMessageCount,
          title,
          unread,
          pinnedAt,
          planning,
        }) => ({
          id,
          workspaceId: project.id === "global" ? null : project.id,
          createdAt,
          updatedAt,
          messageCount,
          userMessageCount,
          unread: unread ?? false,
          pinnedAt,
          title: title?.text,
          archived: archived.has(id),
          isPlanReady: planning?.mode === "plan" && planning.plans.at(-1)?.status === "ready",
        }),
      );
    },
    artifacts: async (project) =>
      (await listFor(project)).flatMap(({ id, title, artifacts }) =>
        artifacts?.length
          ? [
              {
                id,
                workspaceId: project.id === "global" ? null : project.id,
                title: title?.text,
                artifacts: artifacts.map(({ path: _path, ...artifact }) => artifact),
              },
            ]
          : [],
      ),
    load: async (project, id, permission) => {
      const records = id ? await listFor(project) : [];
      const record = records.find((item) => item.id === id);

      if (id && !record) throw new Error("Session not found in project");

      const cwd =
        record?.cwd ??
        (project.id === "global" ? join(standaloneRoot, crypto.randomUUID()) : project.cwd);
      if (project.id === "global") await mkdir(cwd, { recursive: true, mode: 0o700 });
      const sessionManager = record
        ? await SessionManager.open(record.path)
        : SessionManager.draft(cwd, directoryFor(project));
      const modelRuntime = await getRuntime();
      const settingsManager = await SettingsManager.create(agentDir);
      let activeSession: AgentSession;
      const current = () => activeSession;
      const review = createBrowserReview(agentDir, current);
      const { session } = await createAgentSession({
        analyticsSurface: process.env.LOOP_DESKTOP_STATE_DIR ? "desktop" : "web",
        mcpManager,
        skillManager,
        additionalTools: [openUiDocsTool, createArtifactTool(sessionManager, agentDir)],
        codemodeTools: browser
          ? [createBrowserTool(browser, current, browserHost?.select, review)]
          : [],
        cwd,
        agentDir,
        sessionManager,
        modelRuntime,
        settingsManager,
        model: record ? undefined : providers.defaultModel(),
        allowUnavailableModel: true,
        effort: record ? undefined : providers.defaultEffort(),
        permissionPreset: record
          ? undefined
          : (permission ??
            (await settings.read()).permissionPreset ??
            settingsManager.defaultPermissionPreset),
        title: { mode: "first-prompt" },
      });

      activeSession = session;
      const { sessionId } = session;
      const workspace = project.id === "global" ? null : project.id;
      if (browserHost)
        session.subscribe((event) => {
          if (event.type === "agent_settled") return browserHost.taskSettled(sessionId);
          if (event.type === "prompt_timing" && event.timing.finishedAt === undefined) {
            const index = event.timing.userMessageIndex;
            const message = sessionManager.messages[index];
            if (message?.role !== "user") return browserHost.taskStarted(sessionId, workspace);
            const preview = timelinePreviews([message])[0]?.user;
            browserHost.taskStarted(sessionId, workspace, preview, index);
          } else if (event.type === "message_end" && event.message.role === "user") {
            const preview = timelinePreviews([event.message])[0]?.user ?? "";
            const index = session.state.messages.length - 1;
            browserHost.taskStarted(sessionId, workspace, preview, index);
          }
        });
      return session;
    },
    setModel: async (session, choice) => {
      const configured = (await providers.models()).some(
        (model) => model.provider === choice.provider && model.id === choice.id,
      );
      if (!configured) throw new Error("Model not found");
      const model = (await getRuntime()).getModel(choice.provider, choice.id);

      if (!model) throw new Error("Model not found");

      await session.setModel(model, { effort: choice.effort });
      await providers.selectModel({ ...choice, effort: session.effort });
    },
  };
};
