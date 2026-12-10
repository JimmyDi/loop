import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { build } from "vite";

export const browserPageDirectory = resolve(import.meta.dirname, "../src-tauri/src/browser-page");

const bundleNames = { operation: "browser_use.js", "dom-query": "browser_dom_query.js" } as const;

type Entry = keyof typeof bundleNames;

const publish = async (source: string, destination: string) => {
  for (const delay of [20, 50, 100, 200, 400, 0]) {
    try {
      await rename(source, destination);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!delay || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) throw error;
      // Windows readers can briefly prevent replacing an open file.
      await setTimeout(delay);
    }
  }
};

export const buildBrowserPageSource = async (entry: Entry, source = browserPageDirectory) => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      minify: false,
      target: "es2022",
      lib: {
        entry: join(source, entry + ".ts"),
        name: "LoopBrowserPage",
        formats: ["iife"],
        fileName: () => bundleNames[entry],
      },
      rollupOptions: { output: { exports: "default" } },
    },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  const chunk = bundle && "output" in bundle ? bundle.output[0] : undefined;
  if (chunk?.type !== "chunk") throw new Error("Missing browser page bundle for " + entry);
  return "(() => {\n" + chunk.code + "\nreturn LoopBrowserPage;\n})()";
};

export const buildBrowserPageScripts = async (directory: string, input = browserPageDirectory) => {
  await mkdir(directory, { recursive: true });
  await Promise.all(
    (Object.keys(bundleNames) as Entry[]).map(async (entry) => {
      const source = await buildBrowserPageSource(entry, input);
      const destination = join(directory, bundleNames[entry]);
      const temp = destination + "." + randomUUID();
      try {
        await writeFile(temp, source);
        await publish(temp, destination);
      } finally {
        await rm(temp, { force: true });
      }
    }),
  );
};
