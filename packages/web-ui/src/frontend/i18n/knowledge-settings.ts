import { knowledgeSettingsEn } from "./knowledge-settings-en";
import { knowledgeSettingsZh } from "./knowledge-settings-zh";
import { i18n } from "./setup";

for (const [language, knowledgeSettings] of Object.entries({
  en: knowledgeSettingsEn,
  zh: knowledgeSettingsZh,
}))
  i18n.addResourceBundle(language, "translation", { knowledgeSettings }, true, true);
