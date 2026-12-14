import { useId, useState } from "react";
import type { InputHTMLAttributes } from "react";
import { useTranslation } from "react-i18next";

import { ActionButton } from "./ActionButton";
import "./PasswordInput.css";

export const PasswordInput = ({
  id,
  disabled,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) => {
  const { t } = useTranslation();
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);
  const action = t(visible ? "hidePassword" : "showPassword");

  return (
    <div className="password-input">
      <input {...input} id={inputId} disabled={disabled} type={visible ? "text" : "password"} />
      <ActionButton
        className="ghost icon password-input-toggle"
        aria-label={action}
        aria-controls={inputId}
        title={action}
        disabled={disabled}
        onClick={() => setVisible((previous) => !previous)}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {visible ? (
            <path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M6.4 6.4A15.4 15.4 0 0 0 2 12s3.5 6 10 6c2.1 0 3.9-.6 5.6-1.6M10 6.2A10 10 0 0 1 12 6c6.5 0 10 6 10 6s-.7 1.2-2 2.5" />
          ) : (
            <>
              <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
              <circle cx="12" cy="12" r="2" />
            </>
          )}
        </svg>
      </ActionButton>
    </div>
  );
};
