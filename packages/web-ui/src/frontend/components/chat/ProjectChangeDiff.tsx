import { useEffect, useMemo, useState } from "react";

import type { highlightProjectFile } from "../../lib/project-file-highlight";
import "./ProjectChangeDiff.css";

type DiffRow = {
  kind: "addition" | "deletion" | "context" | "header";
  text: string;
  old?: number;
  next?: number;
};

const diffRows = (text: string, untracked: boolean): DiffRow[] => {
  let old = 0;
  let next = 0;
  let oldRemaining = 0;
  let nextRemaining = 0;
  const rows: DiffRow[] = [];
  for (const line of text.replace(/\n$/, "").split("\n")) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      old = Number(hunk[1]);
      next = Number(hunk[3]);
      oldRemaining = Number(hunk[2] ?? 1);
      nextRemaining = Number(hunk[4] ?? 1);
      if (!untracked) rows.push({ kind: "header", text: line });
      continue;
    }
    if (nextRemaining && line.startsWith("+")) {
      rows.push({ kind: "addition", text: line.slice(1), next: next++ });
      nextRemaining--;
    } else if (oldRemaining && line.startsWith("-")) {
      rows.push({ kind: "deletion", text: line.slice(1), old: old++ });
      oldRemaining--;
    } else if (oldRemaining && nextRemaining && line.startsWith(" ")) {
      rows.push({ kind: "context", text: line.slice(1), old: old++, next: next++ });
      oldRemaining--;
      nextRemaining--;
    } else {
      rows.push({ kind: "header", text: line });
    }
  }
  return rows;
};

export const ProjectChangeDiff = ({
  path,
  text,
  untracked,
}: {
  path: string;
  text: string;
  untracked: boolean;
}) => {
  const [highlight, setHighlight] = useState<typeof highlightProjectFile>();
  const canHighlight = text.length <= 64 * 1024;
  useEffect(() => {
    if (!canHighlight || highlight) return;
    let active = true;
    void import("../../lib/project-file-highlight").then(
      (module) => {
        if (active) setHighlight(() => module.highlightProjectFile);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [canHighlight, highlight]);
  const rows = useMemo(
    () =>
      diffRows(text, untracked).map((row) => ({
        ...row,
        html: canHighlight && row.kind !== "header" ? highlight?.(path, row.text) : undefined,
      })),
    [canHighlight, highlight, path, text, untracked],
  );

  return (
    <pre className="project-change-diff" data-untracked={untracked} tabIndex={0}>
      {rows.map(({ kind, text, html, old, next }, index) => (
        <span key={index} className="project-diff-row" data-kind={kind}>
          {!untracked && (
            <span className="project-diff-number" aria-hidden="true">
              {old}
            </span>
          )}
          <span className="project-diff-number" aria-hidden="true">
            {next}
          </span>
          {html === undefined ? (
            <code>{text}</code>
          ) : (
            <code dangerouslySetInnerHTML={{ __html: html }} />
          )}
          {"\n"}
        </span>
      ))}
    </pre>
  );
};
