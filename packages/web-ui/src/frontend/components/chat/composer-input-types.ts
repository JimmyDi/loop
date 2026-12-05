export interface ComposerInputProps {
  value: string;
  onChange(text: string, followingSkills?: string[]): void;
  onSubmit(): void;
  disabled: boolean;
  placeholder: string;
  onFiles?(files: File[]): void;
  focusRequest?: number;
  sessionId?: string;
  hideSkills?: boolean;
}
