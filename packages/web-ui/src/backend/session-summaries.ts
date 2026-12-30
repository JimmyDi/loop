import type { ProjectSidebar, SessionSummary } from "../shared/protocol";
import type { SessionRegistry } from "./session-registry";
import type { SessionController } from "./session-controller";

export const sessionSummaries = (
  records: SessionSummary[],
  instances: Iterable<SessionController>,
  workspaceId: string | null,
): SessionSummary[] => {
  const summaries = new Map(
    records.map((record) => [
      record.id,
      { ...record, isGenerating: false, isWaitingForApproval: false, isWaitingForUserInput: false },
    ]),
  );
  for (const controller of instances) {
    if (controller.workspaceId !== workspaceId) continue;
    const { sessionId, state, operation } = controller.snapshot;
    const record = summaries.get(sessionId);
    const users = state.messages.filter((message) => message.role === "user");
    if (!record && !users.length) continue;
    const last = users.at(-1);
    summaries.set(sessionId, {
      id: sessionId,
      workspaceId,
      createdAt: record?.createdAt ?? controller.createdAt,
      updatedAt: record?.updatedAt ?? controller.createdAt,
      ...record,
      ...(last
        ? {
            updatedAt: new Date(
              Math.max(last.timestamp, Date.parse(record?.updatedAt ?? controller.createdAt)),
            ).toISOString(),
          }
        : {}),
      messageCount: state.messages.length,
      userMessageCount: users.length,
      unread: state.unread ?? false,
      pinnedAt: controller.session.sessionManager.getHeader().pinnedAt,
      title: state.title?.text ?? record?.title,
      isGenerating: operation === "prompt",
      isPlanning: operation === "prompt" && state.planning?.mode === "plan",
      isPlanReady:
        state.planning?.mode === "plan" && state.planning.plans.at(-1)?.status === "ready",
      isWaitingForUserInput: !!state.pendingUserInputs?.length,
      isWaitingForApproval:
        state.pendingApprovals?.some((request) => request.sessionId === sessionId) ?? false,
    });
  }
  return [...summaries.values()].sort(
    (a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
  );
};

export const projectSidebar = async (
  registry: SessionRegistry,
  owners: Map<string, string | null>,
  includeUnread: boolean,
  live?: SessionSummary | null,
): Promise<ProjectSidebar> => {
  const projects = await registry.projects.list();
  const groups = await Promise.allSettled(
    projects
      .filter((project) => project.accessible !== false)
      .map(async (project) => {
        const records = await registry.loop.list(
          project,
          includeUnread ? "pinned-or-unread" : "pinned",
        );
        const rows = sessionSummaries(records, registry.activeSessions(), project.id);
        return rows.filter(
          (row) => row.workspaceId === project.id && !row.archived && row.userMessageCount > 0,
        );
      }),
  );
  const result: ProjectSidebar = { pinned: [], unread: [] };
  for (const group of groups) {
    if (group.status === "rejected") {
      result.partial = true;
      continue;
    }
    for (const row of group.value) {
      const { id, workspaceId } = row;
      if (workspaceId === null) continue;
      const session =
        live?.workspaceId === workspaceId && live.id === id
          ? { ...live, pinnedAt: row.pinnedAt ?? live.pinnedAt }
          : row;
      if (session.pinnedAt) {
        owners.set(id, workspaceId);
        result.pinned.push(session);
      }
      if (includeUnread && session.unread) result.unread.push({ id, workspaceId });
    }
  }
  return result;
};
