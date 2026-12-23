import { existsSync, watch } from "node:fs";
import { resolve } from "node:path";

const roots = [
  "../../web-ui/src/backend",
  "../../web-ui/src/shared",
  "../../coding-agent/src",
  "../../agent/src",
  "../../telemetry/src",
  "../src",
];

export const watchDevelopment = (
  changed: (kind: "backend" | "native") => void,
  native: boolean,
) => {
  const watchers = roots.map((path) =>
    watch(resolve(import.meta.dirname, path), { recursive: true }, (_, file) => {
      if (
        file &&
        /(?<![.]test)[.]tsx?$/.test(file) &&
        !(path === "../src" && /^(client|titlebar)[.]/.test(file))
      )
        changed("backend");
    }),
  );
  if (native) {
    const root = resolve(import.meta.dirname, "../src-tauri");
    watchers.push(
      watch(root, (_, file) => {
        if (
          file &&
          /^(Cargo\.(toml|lock)|build\.rs|tauri(\.\w+)?\.conf\.json|Info\.plist)$/.test(file)
        )
          changed("native");
      }),
    );
    for (const folder of ["src", "capabilities", "permissions"]) {
      if (!existsSync(resolve(root, folder))) continue;
      watchers.push(
        watch(resolve(root, folder), { recursive: true }, (_, file) => {
          if (file && /\.(rs|toml|json)$/.test(file) && !/^browser-page[/\\]/.test(file))
            changed("native");
        }),
      );
    }
  }
  return () => {
    for (const watcher of watchers) watcher.close();
  };
};
