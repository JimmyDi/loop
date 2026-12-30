import { useState } from "react";

import { useProjectFileSearch } from "../../hooks/useProjectFileFilter";
import { hasDesktopBrowser } from "../../lib/desktop-browser";
import type { PanelTab } from "../../state/panel-tabs-store";
import { BrowserSearch } from "./BrowserSearch";
import "./PanelSearch.css";

export const PanelSearch = ({
  sessionId,
  visible,
  onOpen,
}: {
  sessionId: string;
  visible: boolean;
  onOpen(tab: PanelTab): void;
}) => {
  const [term, setTerm] = useState("");
  const filter = term.length <= 255 && !/[:?#]/.test(term) ? term : "";
  const { query } = useProjectFileSearch(sessionId, filter, visible);
  const desktop = hasDesktopBrowser();
  return (
    <div className="panel-search">
      <BrowserSearch
        visible={visible}
        launcher={{
          history: desktop,
          filter: setTerm,
          paths: query.data?.paths.slice(0, 5) ?? [],
          open: (path) =>
            onOpen({
              id: "project-file:" + path,
              title: path.split("/").at(-1) ?? path,
              content: { kind: "linked-file", project: true, path },
            }),
        }}
        onNavigate={(url) => {
          if (desktop)
            onOpen({
              id: crypto.randomUUID(),
              title: url.host,
              content: { kind: "browser", url: url.href },
            });
          else window.open(url.href, "_blank", "noopener,noreferrer");
        }}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="10.5" cy="10.5" r="7.5" />
          <path d="m16 16 5 5" />
        </svg>
      </BrowserSearch>
    </div>
  );
};
