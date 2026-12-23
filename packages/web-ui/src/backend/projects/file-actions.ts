import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { promisify } from "node:util";

import { cardFormat } from "../../shared/message-files";
import { HttpError } from "../http/errors";
import { revealPath } from "./message-path";

const run = promisify(execFile);

// Only pass the document as argv. Launch Services supplies the application paths.
const handlers = `ObjC.import("AppKit");
function run(args) {
  const workspace = $.NSWorkspace.sharedWorkspace;
  const url = $.NSURL.fileURLWithPath(args[0]);
  const preferred = ObjC.unwrap(workspace.URLForApplicationToOpenURL(url).path);
  const urls = workspace.URLsForApplicationsToOpenURL(url);
  const result = [];
  for (let i=0; i<urls.count; i++) {
    const path = ObjC.unwrap(urls.objectAtIndex(i).path);
    const name = ObjC.unwrap($.NSFileManager.defaultManager.displayNameAtPath(path)).replace(/[.]app$/i, "");
    const app = {path, name, preferred:path===preferred};
    try {
      const image = workspace.iconForFile(path);
      const small = $.NSImage.alloc.initWithSize($.NSMakeSize(36,36));
      small.lockFocus;
      image.drawInRect($.NSMakeRect(0,0,36,36));
      small.unlockFocus;
      const bitmap = $.NSBitmapImageRep.imageRepWithData(small.TIFFRepresentation);
      const data = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.dictionary);
      app.icon = ObjC.unwrap(data.base64EncodedStringWithOptions(0));
    } catch (_) {}
    if(app.preferred) result.unshift(app); else result.push(app);
  }
  return JSON.stringify(result);
}`;

type Handler = { path: string; name: string; preferred: boolean; icon?: string };

const linuxApplications = async (path: string): Promise<Handler[]> => {
  const options = { env: { ...process.env, LC_ALL: "C" }, timeout: 5000 };
  const mime = (await run("xdg-mime", ["query", "filetype", path], options)).stdout.trim();
  if (!/^[a-z0-9.+-]+[/][a-z0-9.+-]+$/i.test(mime)) return [];
  const { stdout } = await run("gio", ["mime", mime], options);
  const preferred = stdout.match(/^Default application .*?: (.+)$/m)?.[1];
  const ids = new Set(
    stdout
      .split("\n")
      .map((line) => line.trim())
      .filter((id) => /^[a-z0-9_.-]+[.]desktop$/i.test(id)),
  );
  if (preferred && /^[a-z0-9_.-]+[.]desktop$/i.test(preferred)) ids.add(preferred);
  const roots = [
    process.env.XDG_DATA_HOME || join(homedir(), ".local/share"),
    ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":"),
  ];
  const result: Handler[] = [];
  for (const id of ids) {
    for (const root of roots) {
      if (!root.startsWith("/")) continue;
      const file = join(root, "applications", id);
      const data = await readFile(file, "utf8").catch(() => undefined);
      if (!data) continue;
      const name = data.match(/^Name=(.+)$/m)?.[1];
      if (name && !/^Hidden=true$/m.test(data))
        result.push({ path: file, name, preferred: id === preferred });
      break;
    }
  }
  return result.sort((a, b) => Number(b.preferred) - Number(a.preferred));
};

const macApplications = async (path: string) => {
  const { stdout } = await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", handlers, path], {
    timeout: 8000,
    maxBuffer: 4194304,
  });
  return JSON.parse(stdout) as Handler[];
};

const applications = async (path: string) => {
  const apps =
    process.platform === "darwin" ? await macApplications(path) : await linuxApplications(path);
  return apps.map((app) => ({ ...app, id: createHash("sha256").update(app.path).digest("hex") }));
};

export const fileAction = async (path: string, input: unknown) => {
  if (!cardFormat(path) || !input || typeof input !== "object" || !("action" in input))
    throw new HttpError(400, "invalid_project_path");
  const { action } = input;
  const mac = process.platform === "darwin";
  const windows = process.platform === "win32";
  if (action === "list") {
    const apps = windows ? [] : await applications(path);
    return Response.json({
      apps: apps.map(({ id, name, preferred, icon }) => ({ id, name, preferred, icon })),
      chooser: windows,
    });
  }
  if (action === "reveal") await revealPath(path);
  else if (action === "open" && !("id" in input)) {
    if (mac) await run("/usr/bin/open", [path]);
    else if (windows) await run("rundll32.exe", ["url.dll,FileProtocolHandler", path]);
    else await run("xdg-open", [path]);
  } else if (action === "open" && !windows && "id" in input && typeof input.id === "string") {
    const app = (await applications(path)).find((item) => item.id === input.id);
    if (!app) throw new HttpError(400, "invalid_project_path");
    if (mac) await run("/usr/bin/open", ["-a", app.path, path]);
    else await run("gio", ["launch", app.path, path]);
  } else if (action === "choose" && windows) {
    await run("rundll32.exe", ["shell32.dll,OpenAs_RunDLL", path]);
  } else throw new HttpError(400, "invalid_project_path");
  return new Response(null, { status: 204 });
};
