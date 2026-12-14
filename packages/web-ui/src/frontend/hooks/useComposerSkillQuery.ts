import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { findComposerSkillQuery } from "../lib/composer-skill-query";

export const useComposerSkillQuery = (
  root: RefObject<HTMLDivElement | null>,
  text: string,
  sessionId: string,
  disabled: boolean,
) => {
  const [token, setToken] = useState<ReturnType<typeof findComposerSkillQuery>>();
  const composing = useRef(false);
  const refresh = () => {
    const menu = root.current;
    const doc = menu?.ownerDocument;
    const active = doc?.activeElement as HTMLElement | null;
    if (active && menu?.contains(active)) return;
    const next =
      !composing.current &&
      !disabled &&
      active?.matches('.composer-input[contenteditable="true"]') &&
      menu?.closest("form")?.contains(active)
        ? findComposerSkillQuery(active)
        : undefined;
    setToken((previous) => {
      if (
        !previous ||
        !next ||
        previous.editor !== next.editor ||
        previous.query !== next.query ||
        previous.draftStart !== next.draftStart ||
        previous.start !== next.start ||
        previous.end !== next.end ||
        previous.range.startContainer !== next.range.startContainer ||
        previous.range.startOffset !== next.range.startOffset ||
        previous.range.endContainer !== next.range.endContainer ||
        previous.range.endOffset !== next.range.endOffset
      ) {
        return next;
      }
      return previous;
    });
  };
  const refreshRef = useRef(refresh);
  useLayoutEffect(() => {
    refreshRef.current = refresh;
  });
  useLayoutEffect(() => {
    refreshRef.current();
  }, [root, text, sessionId, disabled]);
  useEffect(() => {
    const form = root.current?.closest("form");
    if (!form) return;
    const sync = () => refreshRef.current();
    const startComposition = () => {
      composing.current = true;
      sync();
    };
    const endComposition = () => {
      composing.current = false;
      sync();
    };
    const dismissOutside = (event: FocusEvent) => {
      if (!form.contains(event.relatedTarget as Node | null)) {
        composing.current = false;
        setToken(undefined);
      }
    };
    form.ownerDocument.addEventListener("selectionchange", sync);
    form.addEventListener("input", sync);
    form.addEventListener("focusin", sync);
    form.addEventListener("focusout", dismissOutside);
    form.addEventListener("compositionstart", startComposition);
    form.addEventListener("compositionend", endComposition);
    return () => {
      form.ownerDocument.removeEventListener("selectionchange", sync);
      form.removeEventListener("input", sync);
      form.removeEventListener("focusin", sync);
      form.removeEventListener("focusout", dismissOutside);
      form.removeEventListener("compositionstart", startComposition);
      form.removeEventListener("compositionend", endComposition);
    };
  }, [root]);
  return { token, setToken, composing };
};
