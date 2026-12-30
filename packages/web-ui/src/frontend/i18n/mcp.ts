import { mcpEn } from "./mcp-en";
import { mcpZh } from "./mcp-zh";
import { i18n } from "./setup";

for (const [language, mcp] of Object.entries({
  en: mcpEn,
  zh: mcpZh,
}))
  i18n.addResourceBundle(language, "translation", { mcp }, true, true);
