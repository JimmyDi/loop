import type { Project, SessionSnapshot } from "../../shared/protocol";
import { useWorkspace } from "../state/workspace-store";
import { command } from "./api";

export const createProjectDraft = async (workspaceId: string | null, previous: SessionSnapshot) => {
  let next = await command<SessionSnapshot>("/sessions", { workspaceId });
  if (
    next.model.provider !== previous.model.provider ||
    next.model.id !== previous.model.id ||
    next.effort !== previous.effort
  ) {
    next = await command<SessionSnapshot>(
      "/sessions/" + next.sessionId + "/model",
      {
        provider: previous.model.provider,
        id: previous.model.id,
        effort: previous.effort,
      },
      "PUT",
    );
  }
  if (
    previous.state.permissionPreset &&
    next.state.permissionPreset !== previous.state.permissionPreset
  ) {
    next = await command<SessionSnapshot>(
      "/sessions/" + next.sessionId + "/permission",
      {
        preset: previous.state.permissionPreset,
      },
      "PUT",
    );
  }
  return next;
};

export const openNewTask = async (projects: Project[], prepare?: (id: string) => Promise<void>) => {
  const current = useWorkspace.getState().active?.workspaceId;
  const project = projects.find((item) => item.id === current && item.accessible !== false);
  const workspaceId = project?.id ?? null;
  const { sessionId } = await command<SessionSnapshot>("/sessions", { workspaceId });
  if (prepare) await prepare(sessionId);
  useWorkspace.getState().open({ id: sessionId, workspaceId });
};
