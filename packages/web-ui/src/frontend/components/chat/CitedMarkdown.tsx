import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";

import { decorateCitations, openCitation } from "../../lib/knowledge-citations";
import { parseCitation } from "../../../shared/citation-ranges";
import { taskSourcePreview, taskSources } from "../../lib/task-sources";
import { MarkdownText } from "./MarkdownText";
import "./CitedMarkdown.css";

// Walk only as far as the passage and bound the preview even for single-line files.
const excerpt = (text: string, { start, end }: { start: number; end: number }) => {
  let previous = 0;
  let offset = 0;
  for (let line = 1; line < start; line++) {
    previous = offset;
    const next = text.indexOf("\n", offset);
    if (next < 0) return;
    offset = next + 1;
  }
  let stop = offset;
  for (let line = start; line <= end; line++) {
    const next = text.indexOf("\n", stop);
    if (next < 0 && line !== end) return;
    stop = next < 0 ? text.length : next + 1;
  }
  const before = text.slice(Math.max(previous, offset - 120), offset);
  const after = text.slice(stop, stop + 120).split("\n", 1)[0];
  const quote = text.slice(offset, Math.min(stop, offset + 800));
  return { before, quote: stop - offset > 800 ? quote + "…" : quote, after };
};

export const CitedMarkdown = ({
  session,
  text,
  streaming,
}: {
  session: string;
  text: string;
  streaming: boolean;
}) => {
  const { t } = useTranslation();
  const { data } = useQuery({ ...taskSources(session), retry: false, staleTime: 30_000 });
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tooltip = useRef<HTMLDivElement>(null);
  const id = useId();
  const show = useCallback((button?: HTMLButtonElement) => {
    clearTimeout(timer.current);
    if (!button) setAnchor(undefined);
    else
      timer.current = setTimeout(() => {
        if (button.isConnected) setAnchor(button);
      }, 180);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const citations = useMemo(() => {
    if (!data?.length) return;
    return {
      decorate: (root: HTMLElement) =>
        decorateCitations(root, data, (start, end) =>
          t(start === end ? "filePreview.citationLine" : "filePreview.citationLines", {
            start,
            end,
          }),
        ),
      open: (button: HTMLButtonElement) => {
        show();
        openCitation(session, button, data);
      },
      preview: show,
    };
  }, [data, session, show, t]);
  const citation = useMemo(() => parseCitation(anchor?.dataset.citation ?? ""), [anchor]);
  const source = data?.find((item) => item.id === citation?.documentId);
  const query = useQuery({
    ...taskSourcePreview(session, source?.id ?? ""),
    enabled: !!source,
    staleTime: 30_000,
    gcTime: 30_000,
    retry: false,
  });
  const passage = useMemo(
    () =>
      citation &&
      query.data &&
      citation.ranges.slice(0, 3).map((range) => excerpt(query.data!.text, range)),
    [citation, query.data],
  );
  useLayoutEffect(() => {
    const tip = tooltip.current;
    if (!anchor || !tip) return;
    if (!anchor.isConnected) return show();
    const rect = anchor.getBoundingClientRect();
    const bounds = tip.getBoundingClientRect();
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - bounds.width - 12));
    const top =
      rect.bottom + 8 + bounds.height <= window.innerHeight - 12
        ? rect.bottom + 8
        : Math.max(12, rect.top - bounds.height - 8);
    tip.style.left = left + "px";
    tip.style.top = top + "px";
    anchor.setAttribute("aria-describedby", id);
    return () => anchor.removeAttribute("aria-describedby");
  }, [anchor, id, passage, query.isPending, source, show, text]);
  useEffect(() => {
    if (!anchor) return;
    const close = (event: Event) => {
      if (event.type === "keydown" && (event as KeyboardEvent).key !== "Escape") return;
      show();
    };
    document.addEventListener("keydown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("keydown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [anchor, show]);
  return (
    <>
      <MarkdownText text={text} streaming={streaming} citations={citations} />
      {anchor &&
        source &&
        createPortal(
          <div ref={tooltip} id={id} role="tooltip" className="citation-preview">
            <header>
              <strong>{source.name}</strong> <span>{anchor.dataset.range}</span>
            </header>
            {passage?.some(Boolean)
              ? passage.map(
                  (item, index) =>
                    item && (
                      <div key={citation!.ranges[index]!.start}>
                        {passage.length === 1 && item.before}
                        <mark>{item.quote}</mark>
                        {passage.length === 1 && item.after}
                      </div>
                    ),
                )
              : t(query.isPending ? "loading" : "filePreview.citationUnavailable")}
          </div>,
          document.body,
        )}
    </>
  );
};
