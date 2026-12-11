import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { desktopTerminalSession } from "../../lib/terminal-session";
import type { TerminalStatus } from "../../lib/terminal-session";
import "@xterm/xterm/css/xterm.css";
import "./ProjectTerminalPanel.css";

export const ProjectTerminalPanel = ({
  id,
  sessionId,
  visible,
}: {
  id: string;
  sessionId: string;
  visible: boolean;
}) => {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<TerminalStatus>({ phase: "starting" });
  useEffect(() => {
    if (visible && host.current)
      return desktopTerminalSession(id, sessionId).attach(host.current, setStatus);
  }, [id, sessionId, visible]);
  return (
    <div className="project-terminal-panel">
      <div className="project-terminal-host" ref={host} />
      {status.phase === "starting" && <p role="status">{t("terminal.starting")}</p>}
      {status.phase === "failed" && <p role="alert">{t("terminal.failed")}</p>}
      {status.phase === "ended" && (
        <p role="status">
          {status.code === null ? t("terminal.ended") : t("terminal.exited", { code: status.code })}
        </p>
      )}
    </div>
  );
};
