import type { ClipboardEvent, KeyboardEvent } from "react";
import { useComposerInput } from "../../hooks/useComposerInput";
import "./ComposerTextSegment.css";

export const ComposerTextSegment = ({
  text,
  offset,
  primary,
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
  primary: boolean;
  disabled: boolean;
  placeholder: string;
  empty: boolean;
  onChange(text: string): void;
  onSubmit(): void;
  onNavigate(event: KeyboardEvent<HTMLDivElement>): boolean;
  onPaste(event: ClipboardEvent<HTMLDivElement>, pasteText: () => void, update: () => void): void;
}) => {
  const editor = useComposerInput(text, onChange, onSubmit);
  return (
    <div
      {...editor}
      className={primary ? "composer-input" : "composer-input composer-input-before-skills"}
      data-empty-prefix={!primary && text.length === 0}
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
