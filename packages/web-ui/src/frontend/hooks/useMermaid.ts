import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useTheme } from "../state/theme-store";

type Translate = ReturnType<typeof useTranslation>["t"];
type Preview = { figure: HTMLElement; dispose: () => void };

type Diagram = {
  source: string;
  dark: boolean;
  controller: AbortController;
  pre: HTMLElement;
  streaming: boolean;
  t: Translate;
  createPreview?: (t: Translate) => Preview;
  preview?: Preview;
  failed?: boolean;
  notice?: HTMLElement;
};

const clearPreview = (diagram: Diagram) => {
  if (diagram.preview) {
    const { figure, dispose } = diagram.preview;
    dispose();
    if (diagram.pre.parentElement === figure) {
      diagram.pre.hidden = false;
      figure.replaceWith(diagram.pre);
    }
    diagram.preview = undefined;
  }
  diagram.notice?.remove();
  diagram.notice = undefined;
};

const disposeDiagram = (diagram: Diagram) => {
  diagram.controller.abort();
  clearPreview(diagram);
};

const syncPreview = (diagram: Diagram) => {
  const { pre, t, createPreview } = diagram;
  if (createPreview) {
    diagram.preview ??= createPreview(t);
    const { figure } = diagram.preview;
    if (pre.parentElement === figure) return;

    figure.querySelector("pre")?.remove();
    pre.hidden = true;
    pre.before(figure);
    figure.append(pre);
  } else if (diagram.failed && !diagram.streaming && !diagram.notice) {
    const notice = document.createElement("p");
    notice.className = "markdown-mermaid-error";
    notice.textContent = t("mermaidFailed");
    pre.after(notice);
    diagram.notice = notice;
  }
};

const renderDiagram = async (diagram: Diagram) => {
  const { source, dark, controller } = diagram;
  try {
    const [{ renderMermaid }, { createMermaidCopyButton }] = await Promise.all([
      import("../lib/mermaid"),
      import("../lib/mermaid-copy"),
    ]);
    if (controller.signal.aborted) return;
    const svg = await renderMermaid(source, dark, controller.signal);
    if (controller.signal.aborted) return;

    diagram.createPreview = (t) => {
      const figure = document.createElement("div");
      figure.className = "markdown-mermaid";
      const preview = document.createElement("div");
      preview.className = "markdown-mermaid-preview";
      preview.setAttribute("role", "region");
      preview.setAttribute("aria-label", t("mermaidDiagram"));
      preview.tabIndex = 0;
      preview.innerHTML = svg;
      const { button, dispose } = createMermaidCopyButton(source, {
        copy: t("mermaidCopy"),
        copied: t("copied"),
        failed: t("copyFailed"),
      });
      figure.append(button, preview);
      return { figure, dispose };
    };
  } catch {
    if (controller.signal.aborted) return;
    diagram.failed = true;
  }
  syncPreview(diagram);
};

export const useMermaid = (html: string, streaming: boolean) => {
  const ref = useRef<HTMLDivElement>(null);
  const diagrams = useRef(new Map<number, Diagram>());
  const theme = useTheme((state) => state.theme);
  const { t } = useTranslation();
  const [systemDark, setSystemDark] = useState(
    () =>
      typeof window !== "undefined" &&
      !!window.matchMedia?.("(prefers-color-scheme: dark)").matches,
  );
  const dark = theme === "dark" || (theme === "system" && systemDark);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const update = () => setSystemDark(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useLayoutEffect(() => {
    return () => {
      const current = diagrams.current;
      for (const diagram of current.values()) disposeDiagram(diagram);
      current.clear();
    };
  }, []);

  // React replaces the Markdown HTML on text updates. Restore matching previews before paint.
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const codes = [...root.querySelectorAll<HTMLElement>("pre > code.language-mermaid")];
    const previous = diagrams.current;
    const next = new Map<number, Diagram>();

    for (const [index, code] of codes.entries()) {
      const pre = code.parentElement!;
      const source = code.textContent ?? "";
      if (!source.trim() || (streaming && code.hasAttribute("data-mermaid-open"))) continue;

      const saved = previous.get(index);
      if (saved?.source === source && saved.dark === dark && (!saved.failed || streaming)) {
        previous.delete(index);
        if (saved.t !== t) clearPreview(saved);
        Object.assign(saved, { pre, streaming, t });
        next.set(index, saved);
        syncPreview(saved);
      } else {
        const diagram = { source, dark, controller: new AbortController(), pre, streaming, t };
        next.set(index, diagram);
        void renderDiagram(diagram);
      }
    }

    for (const diagram of previous.values()) disposeDiagram(diagram);
    diagrams.current = next;
  }, [html, dark, streaming, t]);

  return ref;
};
