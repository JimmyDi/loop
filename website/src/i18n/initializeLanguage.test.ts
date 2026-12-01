import { afterEach, expect, it, vi } from "vitest";

import { languageBootstrap, render } from "../prerender";
import { pageMetadata } from "../page-metadata";
import { translations } from "../translations";

afterEach(() => {
  document.body.innerHTML = "";
  delete document.documentElement.dataset.languagePending;
  vi.unstubAllGlobals();
});

it.each([
  { languages: ["en-US", "zh-CN"], language: "en" },
  { languages: ["zh-Hant", "en-US"], language: "zh" },
  { languages: ["fr-FR"], language: "en" },
  { languages: [], language: "en" },
] as const)(
  "selects $language markup before hydration for $languages",
  ({ languages, language }) => {
    vi.stubGlobal("navigator", { languages, language: "en-GB" });
    document.documentElement.dataset.languagePending = "true";
    document.head.innerHTML =
      '<title></title><meta name="description" /><meta property="og:title" /><meta property="og:description" /><meta property="og:locale" />';
    document.body.innerHTML =
      `<div id="root">${render("/loop/", "zh")}</div>` +
      `<template id="initial-english">${render("/loop/", "en")}</template>`;
    // Execute the exact self-contained script written to the production HTML.
    new Function(languageBootstrap())();
    const root = document.getElementById("root")!;
    expect(root.dataset.language).toBe(language);
    expect(root.querySelector("h1")?.textContent).toContain(
      language === "zh" ? "实现。" : "reality.",
    );
    expect(document.getElementById("initial-english")).toBeNull();
    expect(document.title).toBe(translations[language].title);
    expect(document.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(
      translations[language].description,
    );
    expect(document.querySelector('meta[property="og:locale"]')?.getAttribute("content")).toBe(
      language === "zh" ? "zh_CN" : "en_US",
    );
    expect(document.documentElement.dataset.languagePending).toBeUndefined();
    expect(root.querySelector('img[src*="product/storefront-"]')?.getAttribute("src")).toContain(
      `/loop/product/storefront-filters-${language}-light.webp`,
    );
  },
);

it.each(["zh", "en"] as const)(
  "honors the explicit %s blog URL over the browser preference",
  (locale) => {
    vi.stubGlobal("navigator", { languages: [locale === "en" ? "zh-CN" : "en-US"] });
    document.body.innerHTML =
      '<div id="root" data-rendered-language="' +
      locale +
      '">' +
      render("/", locale, "blog/") +
      '</div><template id="initial-english">' +
      render("/", "en", "blog/") +
      "</template>";
    new Function(languageBootstrap((locale === "en" ? "en/" : "") + "blog/"))();
    expect(document.getElementById("root")?.dataset.language).toBe(locale);
    expect(document.documentElement.lang).toBe(locale === "en" ? "en" : "zh-CN");
  },
);

it("keeps the docs language and description in a Chinese browser before hydration", () => {
  const path = "docs/web/voice/";
  vi.stubGlobal("navigator", { languages: ["zh-CN"] });
  document.head.innerHTML = '<meta name="description"><meta property="og:locale">';
  document.body.innerHTML = '<div id="root">' + render("/", "zh", path) + "</div>";
  new Function(languageBootstrap(path))();
  expect(document.getElementById("root")?.dataset.language).toBe("zh");
  expect(document.documentElement.lang).toBe("en");
  expect(document.querySelector<HTMLMetaElement>('meta[property="og:locale"]')?.content).toBe(
    "en_US",
  );
  expect(document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content).toBe(
    pageMetadata(path, "en").description,
  );
  expect(
    document.querySelector("[data-content-article]")?.closest("[lang]")?.getAttribute("lang"),
  ).toBe("en");
});
