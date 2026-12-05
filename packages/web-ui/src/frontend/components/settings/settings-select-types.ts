export interface SettingsSelectOption {
  value: string;
  name: string;
  description?: string;
}

export interface SettingsSelectProps {
  label: string;
  descriptionId?: string;
  value: string;
  disabled?: boolean;
  options: SettingsSelectOption[];
  onChange(value: string): void;
}
