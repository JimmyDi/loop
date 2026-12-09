import { useLayoutEffect, useRef } from "react";
import type { ClipboardEvent, KeyboardEvent } from "react";

import {
  insertPlainText,
  isArrowKeyText,
  moveComposerCaret,
  readComposer,
  removeArrowKeyText,
  shouldSubmit,
} from "../lib/composer-dom";
import { isMacOS } from "../lib/environment";
import { useComposerPreferences } from "../state/composer-preferences";

export const useComposerInput = <T extends HTMLElement = HTMLDivElement>(
  value: string,
  onChange: (text: string) => void,
  onSubmit: () => void,
  mounted = true,
) => {
  const ctrlEnterToSend = useComposerPreferences((state) => state.ctrlEnterToSend);
  const ref = useRef<T>(null);
  const composing = useRef(false);
  const update = () => {
    const input = ref.current;
    if (!input) return;
    const removed = !composing.current && removeArrowKeyText(input);
    const text = readComposer(input);
    if (removed && text === value) return;
    window.dispatchEvent(new window.Event("loop-voice-edit"));
    onChange(text);
  };

  useLayoutEffect(() => {
    const input = ref.current;
    if (!input) return;
    // WebKit can surface AppKit arrow-key codes as text during key repeat.
    const preventArrowText = (event: InputEvent) => {
      if (event.data && isArrowKeyText(event.data)) {
        event.preventDefault();
      }
    };
    input.addEventListener("beforeinput", preventArrowText);
    return () => input.removeEventListener("beforeinput", preventArrowText);
  }, [mounted]);

  useLayoutEffect(() => {
    if (ref.current && !composing.current && readComposer(ref.current) !== value) {
      ref.current.textContent = value;
    }
  }, [value, mounted]);

  const onKeyDown = (event: KeyboardEvent<T>) => {
    const isComposing = composing.current || event.nativeEvent.isComposing || event.keyCode === 229;
    if (isArrowKeyText(event.key)) {
      event.preventDefault();
      return;
    }
    // Handle horizontal navigation directly so the WebView cannot insert a key code.
    if (
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      !isComposing &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      moveComposerCaret(event.currentTarget, event.key === "ArrowLeft" ? "left" : "right")
    ) {
      event.preventDefault();
      return;
    }
    if (!shouldSubmit(event.key, event.shiftKey, isComposing)) return;
    if (ctrlEnterToSend) {
      const sendModifier = isMacOS()
        ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey;
      if (!sendModifier || event.altKey) return;
    } else if (window.matchMedia("(pointer: coarse)").matches && !event.ctrlKey && !event.metaKey) {
      return;
    }
    event.preventDefault();
    onSubmit();
  };
  const onPaste = (event: ClipboardEvent<T>) => {
    event.preventDefault();

    if (ref.current) insertPlainText(ref.current, event.clipboardData.getData("text/plain"));

    update();
  };

  return {
    ref,
    onInput: update,
    onKeyDown,
    onPaste,
    onCompositionStart: () => {
      composing.current = true;
    },
    onCompositionEnd: () => {
      composing.current = false;
      update();
    },
  };
};
