import { startServer } from "@loop/web-ui";
import type { ServerMaintenance } from "@loop/web-ui";
import { resolve } from "node:path";

import { createBrowserTransport } from "../src/browser-transport";
import { createHeadlessBrowser } from "../src/headless-browser";

const send = (message: object): Promise<void> =>
  new Promise((resolve, reject) => {
    if (!process.connected || !process.send) {
      reject(new Error("Desktop development supervisor disconnected"));
      return;
    }
    process.send(message, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });

const browser = createBrowserTransport(send);
const data = process.env.LOOP_DESKTOP_STATE_DIR;
if (!data) throw new Error("Desktop launch configuration is missing");
const browserHost = await createHeadlessBrowser({
  data,
  desktop: browser.execute,
  scripts: resolve(import.meta.dirname, "../src-tauri/src"),
});

let maintenance: ServerMaintenance;
let closing: Promise<void> | undefined;
const backend = await startServer(0, {
  browser: browser.execute,
  browserHost,
  assetsDir: resolve(import.meta.dirname, "../../web-ui/dist/web"),
  authorize: (request) => request.headers.get("x-loop-desktop") === process.env.LOOP_DESKTOP_TOKEN,
  onMaintenance: (value) => {
    maintenance = value;
  },
});
browserHost.protect(backend.url);
const close = () => (closing ??= backend.close());

process.on("disconnect", () => {
  void close().then(
    () => process.exit(0),
    () => process.exit(1),
  );
});

process.on("message", async (command: { id: number; action: string; stop?: boolean }) => {
  if (browser.receive(command)) return;
  let reply: object;
  try {
    let value: unknown;
    if (command.action === "status") value = maintenance.status();
    else if (command.action === "prepare") value = await maintenance.prepare(command.stop === true);
    else if (command.action === "resume") maintenance.resume();
    else if (command.action === "shutdown") await close();
    else throw new Error("Unknown development command");
    reply = { id: command.id, ok: true, value };
  } catch (error) {
    reply = { id: command.id, ok: false, error: String(error) };
  }
  try {
    await send(reply);
  } catch (error) {
    if (process.connected) console.error("Desktop development reply failed", error);
  } finally {
    if (command.action === "shutdown" && process.connected) process.disconnect();
  }
});

try {
  await send({ event: "ready", url: backend.url });
} catch (error) {
  await close();
  if (process.connected) throw error;
}
