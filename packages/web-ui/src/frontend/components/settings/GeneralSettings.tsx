import { useId } from "react";
import { useTranslation } from "react-i18next";

import { isMacOS } from "../../lib/environment";
import { useComposerPreferences } from "../../state/composer-preferences";
import { LanguageSelect } from "./LanguageSelect";
import { PermissionSettings } from "./PermissionSettings";
import "./GeneralSettings.css";

export const GeneralSettings = () => {
  const { t } = useTranslation();
  const shortcut = isMacOS() ? "Command + Return" : "Ctrl + Enter";
  const { ctrlEnterToSend, setCtrlEnterToSend } = useComposerPreferences();
  const shortcutLabelId = useId();
  const shortcutDescriptionId = useId();
  const labelId = useId();
  const sectionId = useId();
  const descriptionId = useId();

  return (
    <>
      <h3 className="settings-section-title general-settings-title">{t("general")}</h3>
      <section className="general-settings-section" aria-labelledby={sectionId}>
        <h4 id={sectionId}>{t("general")}</h4>
        <PermissionSettings />
        <div className="general-settings-row">
          <div className="general-settings-description">
            <span id={labelId}>{t("language")}</span>
            <small id={descriptionId}>{t("languageDescription")}</small>
          </div>
          <LanguageSelect labelId={labelId} descriptionId={descriptionId} />
        </div>
        <div className="general-settings-row">
          <div className="general-settings-description">
            <span id={shortcutLabelId}>{t("sendShortcut", { shortcut })}</span>
            <small id={shortcutDescriptionId}>
              {t("sendShortcutDescription", { enter: isMacOS() ? "Return" : "Enter", shortcut })}
            </small>
          </div>
          <button
            type="button"
            className="plugin-switch"
            role="switch"
            aria-checked={ctrlEnterToSend}
            aria-labelledby={shortcutLabelId}
            aria-describedby={shortcutDescriptionId}
            onClick={() => setCtrlEnterToSend(!ctrlEnterToSend)}
          >
            <span />
          </button>
        </div>
      </section>
    </>
  );
};
