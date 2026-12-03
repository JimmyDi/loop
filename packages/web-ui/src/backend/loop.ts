import { mkdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  createAgentSession,
  getSessionDir,
  getTraceDir,
  SessionArchive,
  SessionManager,
  SettingsManager,
} from "@loop/coding-agent";
import type { AgentSession, ModelRuntime, McpManager, SkillManager } from "@loop/coding-agent";

import type { Project } from "../shared/protocol";
import { ProviderSettings } from "./providers/provider-settings";
import { WebSettings } from "./settings/web-settings";
import { openUiDocsTool } from "./openui-prompt";
import { HttpError } from "./http/errors";

import { createBrowserTool } from "./browser-tools";
import { createArtifactTool } from "./artifact-tool";
import type { BrowserTransport } from "./browser-transport";

import type { LoopBridge } from "./loop-types";
export type { LoopBridge, SessionPort } from "./loop-types";

export const createLoopBridge = (
  agentDir: string,
  providers = new ProviderSettings(join(agentDir, "web-ui", "provider.json")),
  settings = new WebSettings(agentDir),
  mcpManager?: McpManager,
  skillManager?: SkillManager,
  browser?: BrowserTransport,
): LoopBridge => {
  let runtime: Promise<ModelRuntime> | undefined;
  const archives = new Map<string, SessionArchive>();
  const directoryFor = (project: Project) =>
    project.id === "global"
      ? join(agentDir, "sessions", "global")
      : getSessionDir(project.cwd, agentDir);
  const listFor = (project: Project) =>
    SessionManager.list(project.id === "global" ? undefined : project.cwd, directoryFor(project));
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
    standaloneProject: async () => ({ id: "global", name: "Chats", cwd: standaloneRoot }),
    models: () => providers.models(),
    deleteSessions: (project, ids, archivedOnly) =>
      archiveFor(project).delete(project.id === "global" ? undefined : project.cwd, ids, {
        archivedOnly,
      }),
    archive: async (project, ids, archived) => {
      const records = await listFor(project);
      if (ids.some((id) => !records.some((record) => record.id === id)))
        throw new HttpError(404, "session_not_found");
      await archiveFor(project).set(ids, archived);
    },
    list: async (project) => {
      const archived = await archiveFor(project).list();
      return (await listFor(project)).map(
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
      const { session } = await createAgentSession({
        mcpManager,
        skillManager,
        additionalTools: [openUiDocsTool, createArtifactTool(sessionManager, agentDir)],
        codemodeTools: browser ? [createBrowserTool(browser, () => activeSession)] : [],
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
