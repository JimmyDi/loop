import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { HttpError } from "../http/errors";

const run = promisify(execFile);

export const revealPath = async (path: string) => {
  if (process.platform === "darwin") return run("open", ["-R", path]);
  if (process.platform === "win32") {
    try {
      return await run("explorer.exe", ["/select,", path]);
    } catch (error) {
      if ((error as { code?: number }).code !== 1) throw error;
      return;
    }
  }
  try {
    return await run("dbus-send", [
      "--session",
      "--print-reply",
      "--dest=org.freedesktop.FileManager1",
      "/org/freedesktop/FileManager1",
      "org.freedesktop.FileManager1.ShowItems",
      "array:string:" + pathToFileURL(path).href.replaceAll(",", "%2C"),
      "string:",
    ]);
  } catch {
    return run("xdg-open", [dirname(path)]);
  }
};

// Only a local click can create a preview URL. Bind it to the session and exact file.
const previews = new WeakMap<object, Map<string, string>>();

export const linkedFile = (session: object, id: string) => {
  const path = previews.get(session)?.get(id);
  if (!path) throw new HttpError(404, "project_file_not_found");
  return { root: dirname(path), name: basename(path) };
};

export const resolveMessagePath = (cwd: string, source: string) =>
  source.startsWith("~/") ? resolve(homedir(), source.slice(2)) : resolve(cwd, source);

export const openMessagePath = async (session: object, cwd: string, source: string) => {
  if (!source || source.includes("\0") || /^[/\\]{2}/.test(source))
    throw new HttpError(400, "invalid_project_path");
  const absolute = resolveMessagePath(cwd, source);
  const path = await realpath(absolute).catch(() => absolute);
  const info = await stat(path).catch(() => undefined);
  if (info?.isDirectory()) {
    try {
      await revealPath(absolute);
      return Response.json({ kind: "directory" });
    } catch {
      throw new HttpError(500, "session_folder_open_failed");
    }
  }
  const files = previews.get(session) ?? new Map<string, string>();
  previews.set(session, files);
  const id = [...files].find(([, target]) => target === path)?.[0] ?? randomUUID();
  files.delete(id);
  if (files.size >= 512) files.delete(files.keys().next().value!);
  files.set(id, path);
  return Response.json({ kind: "file", path, id });
};
