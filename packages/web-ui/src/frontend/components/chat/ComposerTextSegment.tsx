import type { ClipboardEvent, KeyboardEvent } from "react";
import { useComposerInput } from "../../hooks/useComposerInput";
import "./ComposerTextSegment.css";

export const ComposerTextSegment = ({
  text,
  offset,
  disabled,
  placeholder,
  empty,
  onChange,
  onSubmit,
  onNavigate,
  onPaste,
}: {
  text: string;
  offset: number;
  disabled: boolean;
  placeholder: string;
  empty: boolean;
  onChange(text: string): void;
  onSubmit(): void;
  onNavigate(event: KeyboardEvent<HTMLSpanElement>): boolean;
  onPaste(event: ClipboardEvent<HTMLSpanElement>, pasteText: () => void, update: () => void): void;
}) => {
  const editor = useComposerInput<HTMLSpanElement>(text, onChange, onSubmit);
  return (
    <span
      {...editor}
      className="composer-input"
      data-empty-segment={text.length === 0}
      data-draft-offset={offset}
      data-empty={empty}
      data-placeholder={placeholder}
      contentEditable={!disabled}
      tabIndex={disabled ? -1 : 0}
      role="textbox"
      aria-label={placeholder}
      aria-multiline="true"
      aria-disabled={disabled}
      suppressContentEditableWarning
      spellCheck
      onKeyDown={(event) => {
        if (!onNavigate(event)) editor.onKeyDown(event);
      }}
      onPaste={(event) => onPaste(event, () => editor.onPaste(event), editor.onInput)}
    />
  );
};
