import { SessionActivity } from "./SessionActivity";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { SessionSummary } from "../../../shared/protocol";
import { isRemoteClient } from "../../lib/remote-session";
import { useWorkspace } from "../../state/workspace-store";
import { useSessions } from "../../state/session-store";
import { useProjectMenu } from "../../hooks/useProjectMenu";
import { useSessionActions } from "../../hooks/useSessionActions";
import { ErrorNotice } from "../ui/ErrorNotice";
import { ActionButton } from "../ui/ActionButton";
import type { SessionMenuAction } from "./SessionContextMenu";
import { SessionContextMenu } from "./SessionContextMenu";
import { SessionDeleteDialog } from "./SessionDeleteDialog";
import { SessionRenameInput } from "./SessionRenameInput";
import { SessionPinIcon } from "./SessionPinIcon";
import "./SessionItem.css";

export const SessionItem = ({ session }: { session: SessionSummary }) => {
  const { t } = useTranslation();
  const active = useWorkspace((state) => state.active?.id === session.id);
  const pinned = !!session.pinnedAt;
  const view = useSessions((state) => state.views[session.id]);
  const [point, setPoint] = useState<{ x: number; y: number }>();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const restoreFocus = useRef(false);
  const menu = useProjectMenu(point);
  const action = useSessionActions(session);
  const snapshot = view?.connected ? view.snapshot : undefined;
  const generating = snapshot ? snapshot.operation === "prompt" : session.isGenerating === true;
  const answering = snapshot
    ? !!snapshot.state.pendingUserInputs?.length
    : session.isWaitingForUserInput === true;
  const waiting =
    answering ||
    (snapshot
      ? (snapshot.state.pendingApprovals?.some((request) => request.sessionId === session.id) ??
        false)
      : session.isWaitingForApproval === true);
  const unread = (snapshot ? snapshot.state.unread : session.unread) === true;
  const busy =
    action.pending ||
    waiting ||
    generating ||
    !!(snapshot && (snapshot.operation !== "idle" || snapshot.state.hasPendingSave));
  const title = snapshot?.state.title?.text ?? session.title ?? t("newSession");
  useEffect(() => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false;
      menu.trigger.current?.focus();
    }
  }, [editing, menu.trigger]);
  const choose = (next: SessionMenuAction) => {
    menu.close();
    action.clearError();
    if (next === "rename") setEditing(true);
    else if (next === "pin") void action.setPinned(!pinned);
    else if (next === "readState") void action.setUnread(!unread, snapshot);
    else if (next === "reveal") void action.reveal();
    else if (next === "delete") setDeleting(true);
    else void action.change("archive");
  };
  return (
    <li className="session-item">
      <div
        className="session-item-row"
        data-active={active}
        data-menu-open={menu.open}
        onContextMenu={(event) => {
          if (editing) return;
          event.preventDefault();
          menu.trigger.current?.focus();
          setPoint({ x: event.clientX, y: event.clientY });
          menu.setOpen(true);
        }}
      >
        {editing ? (
          <SessionRenameInput
            id={session.id}
            title={title}
            onClose={() => {
              restoreFocus.current = true;
              setEditing(false);
            }}
          />
        ) : (
          <>
            <button
              ref={menu.trigger}
              type="button"
              className="session-item-open"
              title={title}
              aria-current={active ? "page" : undefined}
              aria-haspopup="menu"
              aria-expanded={menu.open}
              onClick={() =>
                useWorkspace.getState().open({ id: session.id, workspaceId: session.workspaceId })
              }
              onKeyDown={(event) => {
                if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                  event.preventDefault();
                  setPoint(undefined);
                  menu.setOpen(true);
                }
              }}
            >
              {waiting && !answering && (
                <span className="session-list-waiting" aria-hidden="true" />
              )}
              <span className="session-list-title">{title}</span>
              {waiting && (
                <span
                  className={answering ? "session-status-badge" : "session-list-pending"}
                  role={answering ? "status" : "img"}
                  aria-label={t(answering ? "needsInput" : "permissions.waiting")}
                >
                  {answering ? (
                    t("needsInput")
                  ) : (
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 7v5l3 2" />
                    </svg>
                  )}
                </span>
              )}
              <SessionActivity
                session={session}
                snapshot={snapshot}
                waiting={waiting}
                generating={generating}
              />
              {!waiting && !generating && unread && (
                <span
                  className="session-list-unread"
                  role="img"
                  aria-label={t("unread")}
                  title={t("unread")}
                />
              )}
            </button>
            <ActionButton
              className="session-item-action session-item-pin icon ghost"
              aria-label={t(pinned ? "unpinChat" : "pinChat", { name: title })}
              title={t(pinned ? "unpinSession" : "pinSession")}
              aria-pressed={pinned}
              disabled={action.pending}
              onClick={() => void action.setPinned(!pinned)}
            >
              <SessionPinIcon pinned={pinned} />
            </ActionButton>
            {!isRemoteClient() && (
              <ActionButton
                className="session-item-action session-item-archive icon ghost"
                aria-label={t("archiveChat", { name: title })}
                title={t("archiveSession")}
                disabled={busy}
                onClick={() => void action.change("archive")}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M3 4h18v4H3zM9 12h6" />
                </svg>
              </ActionButton>
            )}
          </>
        )}
      </div>
      {!deleting && <ErrorNotice error={action.error} />}
      {menu.open && (
        <SessionContextMenu
          menu={menu}
          title={title}
          disabled={busy}
          pinned={pinned}
          pinDisabled={action.pending}
          unread={unread}
          onChoose={choose}
        />
      )}
      {deleting && (
        <SessionDeleteDialog
          pending={action.pending}
          error={action.error}
          onClose={() => {
            action.clearError();
            setDeleting(false);
          }}
          onConfirm={() => {
            void action.change("delete").then((saved) => {
              if (saved) setDeleting(false);
            });
          }}
        />
      )}
    </li>
  );
};
