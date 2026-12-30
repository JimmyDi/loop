import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

import { en } from "./en";
import { zh } from "./zh";

test("English and Chinese cover identical nonempty interface and error keys", () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  expect(Object.keys(en.errors).sort()).toEqual(Object.keys(zh.errors).sort());

  for (const resource of [en, zh]) {
    for (const value of [...Object.values(resource), ...Object.values(resource.errors)]) {
      if (typeof value === "string") expect(value.trim().length).toBeGreaterThan(0);
    }
  }
});

test("browser initialization does not persist until the user selects a language", () => {
  const result = spawnProcessSync(
    [
      process.execPath,
      "--conditions=loop-source",
      "--import",
      import.meta.resolve("tsx"),
      "--eval",
      `
      import { expect } from "expect";
      const stored = new Map();
      Object.defineProperty(globalThis, "navigator", { value: { languages: ["zh-CN"] } });
      globalThis.document = { documentElement: { lang: "" } };
      globalThis.localStorage = {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, value) => stored.set(key, value),
      };
      const { i18n } = await import("./setup.ts");
      expect(i18n.exists("knowledgeSettings.models")).toBe(false);
      expect(i18n.exists("mcp.reviewCall")).toBe(false);
      expect(i18n.exists("remote.start")).toBe(false);
      expect(i18n.exists("browser.address")).toBe(false);
      expect(i18n.exists("panelSearch")).toBe(false);
      await import("./browser-search.ts");
      expect(i18n.t("browser.address")).toBe("搜索或输入网址");
      expect(i18n.t("panelSearch")).toBe("搜索文件或输入网址");
      expect(i18n.exists("browser.history")).toBe(false);
      await import("./browser-history.ts");
      expect(i18n.t("browser.history")).toBe("浏览历史记录");
      await import("./mcp.ts");
      expect(i18n.t("mcp.reviewCall")).toBe("确认 MCP 调用");
      expect(i18n.exists("remote.start")).toBe(false);
      await import("./remote.ts");
      expect(i18n.t("remote.start")).toBe("连接隧道");
      await import("./knowledge-settings.ts");
      expect(i18n.language).toBe("zh");
      expect(i18n.t("knowledgeSettings.models")).toBe("检索模型");
      expect(document.documentElement.lang).toBe("zh");
      expect(stored.size).toBe(0);
      await i18n.changeLanguage("en");
      expect(i18n.t("knowledgeSettings.models")).toBe("Search models");
      expect(i18n.t("browser.address")).toBe("Search or enter a URL");
      expect(i18n.t("panelSearch")).toBe("Search files or enter a URL");
      expect(i18n.t("browser.history")).toBe("Browsing history");
      expect(i18n.t("mcp.reviewCall")).toBe("Review MCP call");
      expect(i18n.exists("mcp.trustedReads")).toBe(false);
      expect(i18n.t("remote.start")).toBe("Connect Tunnel");
      expect(stored.get("loop.web.language")).toBe(JSON.stringify("en"));
      expect(document.documentElement.lang).toBe("en");
      globalThis.localStorage.setItem = () => { throw new Error("Storage unavailable"); };
      await i18n.changeLanguage("zh");
      expect(document.documentElement.lang).toBe("zh");
    `,
    ],
    { cwd: import.meta.dirname },
  );

  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});

const spawnProcessSync = (argv: string[], options: { cwd?: string } = {}) => {
  const result = spawnSync(argv[0]!, argv.slice(1), options);
  return { ...result, exitCode: result.status };
};
