import { useEffect, useRef, useState } from "react";
import type { ClipboardEvent, KeyboardEvent, MouseEvent, RefObject } from "react";
import { focusComposerEdge, isArrowKeyText, readComposer } from "../lib/composer-dom";

export const pasteFiles = (
  event: ClipboardEvent<HTMLElement>,
  onFiles?: (files: File[]) => void,
) => {
  const files = [...event.clipboardData.files];
  if (!files.length || !onFiles) return false;
  event.preventDefault();
  onFiles(files);
  return true;
};

export const useComposerSelection = (
  area: RefObject<HTMLDivElement | null>,
  disabled: boolean,
  enabled: boolean,
  replaceDraft: (text: string) => void,
) => {
  const [allSelected, setAllSelected] = useState(false);
  const selected = useRef(false);
  const setSelected = (value: boolean) => {
    selected.current = value;
    setAllSelected(value);
  };
  const replace = useRef(replaceDraft);
  replace.current = replaceDraft;
  const selectAll = () => {
    const input = area.current;
    const selection = input?.ownerDocument.getSelection();
    if (!input || !selection) return;
    const range = input.ownerDocument.createRange();
    range.selectNodeContents(input);
    selection.removeAllRanges();
    selection.addRange(range);
    setSelected(true);
  };

  const isAllSelected = () => selected.current && enabled && !disabled;

  const focusTail = () => {
    const last = area.current?.querySelector<HTMLElement>(".composer-input:last-child");
    if (last) focusComposerEdge(last, "start");
  };

  const clearSelection = () => {
    setSelected(false);
    focusTail();
    replaceDraft("");
  };

  useEffect(() => {
    const input = area.current;
    if (!input || disabled || !enabled) return;
    const replaceSelection = (event: InputEvent) => {
      if (
        !event.cancelable ||
        event.isComposing ||
        event.inputType !== "insertText" ||
        !event.data ||
        isArrowKeyText(event.data) ||
        !selected.current
      )
        return;
      event.preventDefault();
      setSelected(false);
      focusTail();
      replace.current(event.data);
    };
    input.addEventListener("beforeinput", replaceSelection);
    return () => input.removeEventListener("beforeinput", replaceSelection);
  }, [area, disabled, enabled]);

  useEffect(() => {
    const input = area.current;
    const view = input?.ownerDocument.defaultView;
    if (
      !input ||
      !view ||
      !allSelected ||
      disabled ||
      !enabled ||
      !view.CSS?.highlights ||
      !view.Highlight
    )
      return;
    const ranges = Array.from(input.children, (child) => {
      const range = input.ownerDocument.createRange();
      range.selectNodeContents(child);
      return range;
    });
    // WebKit can paint the native selection only in the active editing host.
    const highlight = new view.Highlight(...ranges);
    view.CSS.highlights.set("loop-composer-selection", highlight);
    return () => {
      if (view.CSS.highlights.get("loop-composer-selection") === highlight)
        view.CSS.highlights.delete("loop-composer-selection");
    };
  });

  const copy = (event: ClipboardEvent<HTMLElement>) => {
    if (!isAllSelected() || !area.current) return false;
    const text = Array.from(area.current.children, (child) =>
      readComposer(child as HTMLElement),
    ).join("");
    event.preventDefault();
    event.clipboardData.setData("text/plain", text);
    return true;
  };

  return {
    isAllSelected,
    "data-select-all": allSelected && enabled && !disabled,
    onPointerDownCapture: () => setSelected(false),
    onBlur: (event: React.FocusEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSelected(false);
    },
    onCopy: copy,
    onCut: (event: ClipboardEvent<HTMLElement>) => {
      if (!disabled && copy(event)) clearSelection();
    },
    onDoubleClick: (event: MouseEvent<HTMLDivElement>) => {
      if (
        disabled ||
        !enabled ||
        !(event.target as Element).closest(".composer-input, [data-skill-id]")
      )
        return;
      event.preventDefault();
      selectAll();
    },
    onKeyDownCapture: (event: KeyboardEvent<HTMLDivElement>) => {
      if (disabled || !enabled || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key.toLowerCase() === "a" || event.code === "KeyA")
      ) {
        event.preventDefault();
        event.stopPropagation();
        selectAll();
        return;
      }
      if (!isAllSelected() || event.ctrlKey || event.metaKey || event.altKey) return;
      if (
        [
          "Escape",
          "ArrowLeft",
          "ArrowRight",
          "ArrowUp",
          "ArrowDown",
          "Home",
          "End",
          "Tab",
        ].includes(event.key)
      ) {
        setSelected(false);
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        event.stopPropagation();
        clearSelection();
      }
    },
  };
};
