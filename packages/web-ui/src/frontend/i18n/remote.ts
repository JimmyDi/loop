import { remoteEn } from "./remote-en";
import { remoteZh } from "./remote-zh";
import { i18n } from "./setup";

for (const [language, remote] of Object.entries({
  en: remoteEn,
  zh: remoteZh,
}))
  i18n.addResourceBundle(language, "translation", { remote }, true, true);
