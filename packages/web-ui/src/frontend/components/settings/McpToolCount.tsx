import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import type { McpToolDetails } from "../../../shared/mcp";
import "../../i18n/mcp";
import "./McpToolCount.css";

export const McpToolCount = ({
  count,
  names,
  details,
}: {
  count: number;
  names?: string[];
  details?: McpToolDetails[];
}) => {
  const { t } = useTranslation();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string>();
  const visible = open && Boolean(names?.length);
  const label = t("mcp.toolCount", { count });
  const contains = (target: Node | null) =>
    trigger.current?.contains(target) || panel.current?.contains(target);

  const close = () => {
    clearTimeout(timer.current);
    setOpen(false);
    setExpanded(undefined);
  };
  const show = () => {
    clearTimeout(timer.current);
    setOpen(true);
  };
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!contains(document.activeElement)) close();
    }, 150);
  };

  useEffect(() => () => clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    if (!visible || !trigger.current || !panel.current) return;
    panel.current.style.removeProperty("--mcp-tool-list-space");
    const anchor = trigger.current.getBoundingClientRect();
    const bounds = panel.current.getBoundingClientRect();
    const left = Math.max(12, Math.min(anchor.left, window.innerWidth - bounds.width - 12));
    const below = anchor.bottom + 4;
    const spaceBelow = window.innerHeight - 12 - below;
    const spaceAbove = anchor.top - 4 - 12;
    const placeBelow = bounds.height <= spaceBelow || spaceBelow >= spaceAbove;
    const available = Math.max(0, placeBelow ? spaceBelow : spaceAbove);
    panel.current.style.setProperty("--mcp-tool-list-space", available + "px");
    panel.current.style.left = left + "px";
    panel.current.style.top = placeBelow ? below + "px" : "";
    panel.current.style.bottom = placeBelow ? "" : window.innerHeight - anchor.top + 4 + "px";
  }, [visible, names, details]);

  useEffect(() => {
    if (!visible) return;
    const dismiss = (event: Event) => {
      if (event.type === "keydown") {
        if ((event as KeyboardEvent).key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (panel.current?.contains(document.activeElement)) trigger.current?.focus();
      }
      const target = event.target;
      if (
        target instanceof Node &&
        ((event.type === "scroll" && panel.current?.contains(target)) ||
          (event.type === "pointerdown" && contains(target)))
      )
        return;
      close();
    };
    document.addEventListener("keydown", dismiss, true);
    document.addEventListener("pointerdown", dismiss);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("keydown", dismiss, true);
      document.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [visible]);

  if (!names?.length) return <span>{label}</span>;
  const tools: McpToolDetails[] = details?.length
    ? details
    : names.map((name) => ({ name, parameters: [] }));

  return (
    <>
      <button
        type="button"
        className="mcp-tool-count"
        title=""
        ref={trigger}
        aria-expanded={visible}
        aria-controls={visible ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={show}
        onKeyDown={(event) => {
          const first = panel.current?.querySelector("button");
          if (first && event.key === "Tab" && !event.shiftKey) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        {label}
      </button>
      {visible &&
        createPortal(
          <div
            id={id}
            ref={panel}
            role="region"
            aria-label={t("mcp.toolCatalog")}
            className="mcp-tool-panel"
            onMouseEnter={show}
            onMouseLeave={hide}
            onFocus={show}
            onBlur={hide}
            onKeyDown={(event) => {
              const first = event.currentTarget.querySelector("button");
              if (event.key === "Tab" && event.shiftKey && event.target === first) {
                event.preventDefault();
                trigger.current?.focus();
              }
            }}
          >
            <div className="mcp-tool-panel-heading">{t("mcp.toolCatalog")}</div>
            <ul className="mcp-tool-list">
              {tools.map(({ name, description, parameters }, index) => {
                const isExpanded = parameters.length > 0 && expanded === name;
                const detailId = id + "-" + index;
                return (
                  <li key={name} data-expanded={isExpanded}>
                    {parameters.length > 0 ? (
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        aria-controls={isExpanded ? detailId : undefined}
                        aria-describedby={description ? detailId + "-description" : undefined}
                        onClick={() => setExpanded(isExpanded ? undefined : name)}
                      >
                        <code>{name}</code>
                        <span className="mcp-tool-chevron" aria-hidden="true" />
                      </button>
                    ) : (
                      <code className="mcp-tool-label">{name}</code>
                    )}
                    {description && (
                      <p className="mcp-tool-description" id={detailId + "-description"}>
                        {description}
                      </p>
                    )}
                    {isExpanded && (
                      <dl className="mcp-tool-details" id={detailId}>
                        {parameters.map(({ name, types, description, required }) => (
                          <div key={name}>
                            <dt>
                              <code>{name}</code>
                              <span className="mcp-parameter-type" hidden={!types.length}>
                                ({types.join(" | ")})
                              </span>
                              <span className="mcp-parameter-status" data-required={required}>
                                {t(required ? "mcp.required" : "mcp.optional")}
                              </span>
                            </dt>
                            {description && <dd>{description}</dd>}
                          </div>
                        ))}
                      </dl>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>,
          trigger.current?.closest("dialog") ?? document.body,
        )}
    </>
  );
};
