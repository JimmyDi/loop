import { watch } from "node:fs";

import { browserPageDirectory, buildBrowserPageScripts } from "./browser-page-build";

export const watchBrowserPageScripts = async (output: string, input = browserPageDirectory) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = buildBrowserPageScripts(output, input);
  const watcher = watch(input, { recursive: true }, (_, file) => {
    if (file && (!file.endsWith(".ts") || file.endsWith(".test.ts"))) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      pending = pending
        .then(() => buildBrowserPageScripts(output, input))
        .catch((error: unknown) => {
          console.error("Unable to rebuild browser page scripts", error);
        });
    }, 50);
  });
  const close = async () => {
    watcher.close();
    clearTimeout(timer);
    await pending;
  };
  try {
    await pending;
    return close;
  } catch (error) {
    watcher.close();
    clearTimeout(timer);
    throw error;
  }
};
