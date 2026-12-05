import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent } from "react";

import { pasteFiles, useComposerSelection } from "../../hooks/useComposerSelection";
import { useWorkspace } from "../../state/workspace-store";
import { readSkillMessage } from "../../lib/skill-clipboard";
import { atComposerEdge, focusComposerEdge, insertPlainText } from "../../lib/composer-dom";
import { ComposerSkillTokens } from "./ComposerSkillTokens";
import { ComposerTextSegment } from "./ComposerTextSegment";
import type { ComposerInputProps } from "./composer-input-types";
import "./ComposerInput.css";

export const ComposerInput = ({
  value,
  onChange,
  onSubmit,
  disabled,
  placeholder,
  onFiles,
  focusRequest = 0,
  sessionId,
  hideSkills = false,
}: ComposerInputProps) => {
  const area = useRef<HTMLDivElement>(null);
  const appliedFocusRequest = useRef<number | undefined>(undefined);
  const [extraBefore, setExtraBefore] = useState<string>();
  const pendingFocus = useRef<{ index: number; edge: "start" | "end" } | undefined>(undefined);
  const skills = useWorkspace((state) => (sessionId ? state.skills[sessionId] : undefined));
  const previousDraft = useRef({ sessionId, value, skills });
  const visible = hideSkills
    ? []
    : [...(skills ?? [])].sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
  const replaceDraft = (text: string) => {
    if (sessionId) useWorkspace.getState().removeSkill(sessionId);
    onChange(text);
  };
  const { isAllSelected, ...selectionEvents } = useComposerSelection(
    area,
    disabled,
    visible.length > 0,
    replaceDraft,
  );
  let start = 0;
  const segments = visible.map((skill) => {
    const end = Math.min(value.length, skill.offset ?? 0);
    const segment = { start, end, skill };
    start = end;
    return segment;
  });
  const textboxes = () =>
    Array.from(area.current?.querySelectorAll<HTMLElement>(".composer-input") ?? []);

  useLayoutEffect(() => {
    const last = skills?.at(-1);
    const previous = previousDraft.current;
    const inserted =
      last?.offset !== undefined &&
      previous.sessionId === sessionId &&
      previous.skills !== skills &&
      value.length < previous.value.length &&
      /^\$[a-z0-9-]*$/i.test(
        previous.value.slice(last.offset, last.offset + previous.value.length - value.length),
      ) &&
      last;
    previousDraft.current = { sessionId, value, skills };
    if (pendingFocus.current) {
      const { index, edge } = pendingFocus.current;
      const target = textboxes()[index];
      if (target) focusComposerEdge(target, edge);
      pendingFocus.current = undefined;
    } else if (inserted && !disabled) {
      const label = [
        ...(area.current?.querySelectorAll<HTMLElement>("[data-skill-id]") ?? []),
      ].find((item) => item.dataset.skillId === inserted.id);
      const next = label?.nextElementSibling;
      if (next?.matches(".composer-input")) focusComposerEdge(next as HTMLElement, "start");
    }
  });

  useEffect(() => {
    const input = area.current?.querySelector<HTMLElement>(".composer-input:last-child");
    if (!input || disabled || appliedFocusRequest.current === focusRequest) return;
    appliedFocusRequest.current = focusRequest;
    if (
      window.matchMedia("(pointer: coarse)").matches &&
      !area.current?.contains(document.activeElement)
    )
      return;
    focusComposerEdge(input, "end");
  }, [disabled, focusRequest]);

  const navigate = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    if (
      disabled ||
      event.shiftKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return false;
    const input = event.currentTarget;
    const boxes = textboxes();
    const current = boxes.indexOf(input);
    if (event.key === "ArrowRight" && boxes[current + 1] && atComposerEdge(input, "end")) {
      event.preventDefault();
      focusComposerEdge(boxes[current + 1]!, "start");
      return true;
    }
    if (index === 0 || !atComposerEdge(input, "start")) return false;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (boxes[current - 1]) focusComposerEdge(boxes[current - 1]!, "end");
      else {
        pendingFocus.current = { index: 0, edge: "end" };
        setExtraBefore(sessionId);
      }
      return true;
    }
    if (event.key === "Backspace" && sessionId && visible[index - 1]) {
      event.preventDefault();
      if (index < visible.length)
        pendingFocus.current = { index: Math.max(0, current - 1), edge: "end" };
      useWorkspace.getState().removeSkill(sessionId, visible[index - 1]!.id);
      return true;
    }
    return false;
  };

  const paste = (
    event: ClipboardEvent<HTMLDivElement>,
    pasteText: () => void,
    update: () => void,
  ) => {
    if (disabled) return;
    if (pasteFiles(event, onFiles)) return;
    const copied = sessionId
      ? readSkillMessage(
          event.clipboardData.getData("text/html"),
          event.clipboardData.getData("text/plain"),
        )
      : undefined;
    if (isAllSelected()) {
      event.preventDefault();
      replaceDraft(copied?.text ?? event.clipboardData.getData("text/plain"));
      if (copied && sessionId) {
        for (const skill of copied.skills) useWorkspace.getState().selectSkill(sessionId, skill);
      }
      pendingFocus.current = { index: 0, edge: "end" };
      return;
    }
    const merged = new Set([...(skills ?? []), ...(copied?.skills ?? [])].map((s) => s.id));
    if (copied && sessionId && merged.size <= 8) {
      event.preventDefault();
      for (const skill of copied.skills) useWorkspace.getState().selectSkill(sessionId, skill);
      insertPlainText(event.currentTarget, copied.text);
      update();
      return;
    }
    pasteText();
  };

  const renderSegment = (from: number, to: number, index: number, key: string, primary = false) => (
    <ComposerTextSegment
      key={key}
      text={value.slice(from, to)}
      offset={from}
      primary={primary}
      disabled={disabled}
      placeholder={placeholder}
      empty={primary && !value && !visible.length}
      onChange={(text) => {
        const next = value.slice(0, from) + text + value.slice(to);
        const following =
          text.length !== to - from ? visible.slice(index).map((skill) => skill.id) : undefined;
        onChange(next, following);
      }}
      onSubmit={onSubmit}
      onNavigate={(event) => navigate(event, index)}
      onPaste={paste}
    />
  );

  return (
    <div className="composer-input-area" ref={area} {...selectionEvents}>
      {segments.flatMap(({ start, end, skill }, index) => [
        (end > start ||
          (index > 0 && skill.offset !== undefined) ||
          (index === 0 &&
            ((extraBefore === sessionId && sessionId !== undefined) || skill.offset === 0))) &&
          renderSegment(start, end, index, "before-" + skill.id),
        <ComposerSkillTokens key={skill.id} skills={[skill]} disabled={disabled} />,
      ])}
      {renderSegment(start, value.length, visible.length, "tail", true)}
    </div>
  );
};
