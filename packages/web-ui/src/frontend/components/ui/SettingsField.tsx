import { useId } from "react";
import type { InputHTMLAttributes } from "react";

import { PasswordInput } from "./PasswordInput";
import "./SettingsField.css";

export const SettingsField = ({
  label,
  hint,
  type,
  id,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) => {
  const generatedId = useId();
  const field = {
    ...input,
    id: id ?? generatedId,
    "aria-labelledby": generatedId + "-label",
    "aria-describedby": hint ? generatedId + "-hint" : undefined,
  };

  return (
    <div className="settings-field">
      <label id={field["aria-labelledby"]} htmlFor={field.id}>
        {label}
      </label>
      {type === "password" ? <PasswordInput {...field} /> : <input {...field} type={type} />}
      {hint && <small id={field["aria-describedby"]}>{hint}</small>}
    </div>
  );
};
