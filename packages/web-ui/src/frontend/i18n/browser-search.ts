import { i18n } from "./setup";

i18n.addResourceBundle(
  "en",
  "translation",
  {
    "browser.address": "Search or enter a URL",
    "browser.navigation": "Browser navigation",
    "browser.back": "Back",
    "browser.forward": "Forward",
    "browser.reload": "Reload",
    "browser.external": "Open in system browser",
    "browser.error": "Unable to open the browser view.",
    panelSearch: "Search files or enter a URL",
    panelSearchGoogle: "Search Google for “{{query}}”",
    panelSearchOpen: "Open {{url}}",
    panelSearchInvalid: "Enter a valid HTTP or HTTPS address.",
  },
  true,
  true,
);

i18n.addResourceBundle(
  "zh",
  "translation",
  {
    "browser.address": "搜索或输入网址",
    "browser.navigation": "浏览器导航",
    "browser.back": "返回",
    "browser.forward": "前进",
    "browser.reload": "刷新",
    "browser.external": "在系统浏览器中打开",
    "browser.error": "无法打开浏览器视图。",
    panelSearch: "搜索文件或输入网址",
    panelSearchGoogle: "用 Google 搜索“{{query}}”",
    panelSearchOpen: "打开 {{url}}",
    panelSearchInvalid: "请输入有效的 HTTP 或 HTTPS 网址。",
  },
  true,
  true,
);
