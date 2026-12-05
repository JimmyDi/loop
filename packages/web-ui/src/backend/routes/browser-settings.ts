import type { BrowserHost } from "../browser-host";
import type { SessionSnapshot } from "../../shared/protocol";
import type { BrowserSessionStatus, HeadlessBrowserSession } from "../../shared/browser-settings";
import { HttpError } from "../http/errors";
import { readBody } from "../http/input";
import type { SessionRegistry } from "../session-registry";

export const browserSettingsRoutes =
  (host: BrowserHost, registry: SessionRegistry) =>
  async (request: Request, url: URL): Promise<Response | undefined> => {
    if (url.pathname !== "/api/settings/browser") return;
    if (request.method === "PUT") {
      const { mode, autoSwitch } = await readBody(request);
      if ((mode !== "webview" && mode !== "headless") || typeof autoSwitch !== "boolean")
        throw new HttpError(400, "invalid_browser_settings");
      await host.configure({ mode, autoSwitch });
    } else if (request.method === "DELETE") {
      const { id, logout } = await readBody(request);
      if (typeof id !== "string" || typeof logout !== "boolean")
        throw new HttpError(400, "invalid_browser_session");
      if (!host.snapshot().sessions.some((item) => item.id === id))
        throw new HttpError(404, "browser_session_not_found");
      await host.closeSession(id, logout);
    } else if (request.method !== "GET") {
      throw new HttpError(405, "method_not_allowed");
    }
    const snapshot = host.snapshot();
    const chats = new Map(
      [...registry.activeSessions()].map(({ snapshot }) => [snapshot.sessionId, snapshot.state]),
    );
    if (request.method === "GET" && url.searchParams.get("view") === "status") {
      const statuses: BrowserSessionStatus[] = snapshot.sessions.map((session) => ({
        id: session.id,
        status: describeSession(session, chats.get(session.id)).status,
        tabs: session.tabDetails ?? [],
        canTakeControl: session.tabs > 0 && ["running", "idle"].includes(session.status),
      }));
      return Response.json(statuses);
    }
    return Response.json({
      ...snapshot,
      sessions: snapshot.sessions.map((item) => describeSession(item, chats.get(item.id))),
    });
  };

const describeSession = (
  item: HeadlessBrowserSession,
  state: SessionSnapshot["state"] | undefined,
) => {
  const waiting = state?.pendingApprovals?.some(
    (approval) => approval.operation?.kind === "browser-use",
  );
  return {
    ...item,
    title: state?.title?.text,
    status: !["starting", "running"].includes(item.status)
      ? item.status
      : waiting
        ? "approval"
        : state?.pendingUserInputs?.length
          ? "takeover"
          : item.status,
  };
};
