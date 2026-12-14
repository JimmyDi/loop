import type { Language } from "../translations";

type InitialMetadata = Record<
  "title" | "description" | "socialDescription" | "socialLocale" | "lang",
  Record<Language, string>
>;

// Serialized into a parser-blocking script after the static markup, before first paint.
export const initializeLanguage = (
  resolveLanguage: (languages: readonly string[]) => Language,
  metadata: InitialMetadata,
  explicitLanguage?: Language,
): void => {
  const language =
    explicitLanguage ??
    resolveLanguage(navigator.languages.length ? navigator.languages : [navigator.language]);
  const root = document.getElementById("root");
  const english = document.getElementById("initial-english") as HTMLTemplateElement | null;
  if (root && english && language === "en" && root.dataset.renderedLanguage !== "en")
    root.replaceChildren(english.content);
  english?.remove();
  if (root) root.dataset.language = language;
  document.documentElement.lang = metadata.lang[language];
  document.title = metadata.title[language];
  const entries = [
    ['meta[name="description"]', "description"],
    ['meta[property="og:title"]', "title"],
    ['meta[property="og:description"]', "socialDescription"],
    ['meta[property="og:locale"]', "socialLocale"],
  ] as const;
  for (const [selector, key] of entries) {
    document.querySelector(selector)?.setAttribute("content", metadata[key][language]);
  }
  delete document.documentElement.dataset.languagePending;
};
