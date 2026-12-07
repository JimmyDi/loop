import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { blogPlugin } from "./scripts/blog-plugin.ts";
import { contentPlugin } from "./scripts/content-plugin.ts";
import { resolveDesktopDownloads } from "./src/desktop-download.ts";

export default defineConfig(async ({ command, isPreview }) => ({
  plugins: [react(), contentPlugin(), blogPlugin()],
  define:
    command === "serve" && !isPreview
      ? { __DESKTOP_DOWNLOADS__: JSON.stringify(await resolveDesktopDownloads()) }
      : {},
  server: {
    fs: {
      strict: true,
      allow: [import.meta.dirname],
    },
  },
}));
