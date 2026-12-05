import { setTimeout as delay } from "node:timers/promises";

import { stopOwnedChromium } from "./chromium-process";

const graceMs = 5_000;
const heartbeatExpiryMs = 30_000;
const inactivityMs = 30 * 60_000;
const workerGraceMs = 10_000;
const workerPid = process.ppid;
const [, , id, reason, supervisor] = process.argv;
if (!id || !/^[a-f0-9-]{36}$/.test(id) || !process.send) process.exit(1);
const trigger =
  reason === "locked" || reason === "hidden" || reason === "unavailable" ? reason : "headless";

let ending: string | undefined;
let forcing = false;
let supervisorLost = false;
let browserClosed = false;
let forceTimer: ReturnType<typeof setTimeout> | undefined;
let lastPulse = performance.now();
let lastActivity = lastPulse;
const poll = setInterval(() => {
  const now = performance.now();
  if (now - lastPulse >= heartbeatExpiryMs) end("heartbeat-expired");
  else if (now - lastActivity >= inactivityMs) end("browser-inactive");
}, 5_000);

const report = (event: string, cause: string) => {
  console.error(
    JSON.stringify({ component: "desktop-browser", event, cause, time: new Date().toISOString() }),
  );
};
const finish = (code = 0) => {
  clearInterval(poll);
  clearTimeout(forceTimer);
  browserClosed = true;
  if (!supervisorLost || !process.connected) process.exit(code);
  // Let the worker finish its shutdown while we keep watching its exit deadline.
  process.send?.("stopped", () => {});
};
const supervisorDisconnected = () => {
  if (supervisorLost) return;
  supervisorLost = true;
  end("supervisor-disconnected");
  setTimeout(() => {
    try {
      if (workerPid > 1 && process.ppid === workerPid && process.connected) {
        report("forced-backend-exit", "supervisor-disconnected");
        process.kill(workerPid, "SIGKILL");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH")
        report("backend-exit-failed", "supervisor-disconnected");
    }
    if (browserClosed) process.exit(0);
  }, workerGraceMs);
};
const force = async (cause: string) => {
  if (forcing || browserClosed) return;
  forcing = true;
  const groups = new Set<number>();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const result = await stopOwnedChromium(id, groups);
      if (result.found) report("forced-exit", cause);
      if (!result.remaining) {
        report("exited", cause);
        finish();
        return;
      }
    } catch {
      // Retry process inspection once the operating system has settled.
    }
    await delay(250);
  }
  report("cleanup-failed", cause);
  finish(1);
};
const end = (cause: string) => {
  if (ending) return;
  ending = cause;
  forceTimer = setTimeout(() => void force(cause), graceMs);
};

process.on("message", (message) => {
  if (message === "heartbeat") lastPulse = performance.now();
  if (message === "activity") lastActivity = performance.now();
  if (message === "started") report("started", trigger);
  if (message === "shutdown") end("backend-shutdown");
  if (message === "close") end("session-closed");
  if (message === "closed" && !forcing && !browserClosed) {
    report("exited", ending ?? "session-closed");
    finish();
  }
});
process.on("disconnect", () => {
  if (browserClosed) process.exit(0);
  end("backend-disconnected");
});
if (supervisor === "supervised") {
  process.stdin.once("end", supervisorDisconnected);
  process.stdin.once("error", supervisorDisconnected);
  process.stdin.resume();
}
process.send("ready", () => {});
