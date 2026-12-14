import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const options = { timeout: 3_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true };

export const chromiumMarker = (id: string) => "--loop-owned-browser=" + id;

const windowsRoots = async (marker: string) => {
  const filter = [
    "$m = [regex]::Escape($env:LOOP_BROWSER_MARKER);",
    "Get-CimInstance Win32_Process | Where-Object {",
    "$_.Name -in @('chrome.exe', 'msedge.exe') -and",
    "$_.CommandLine -match ('(?:^|[\s\x22])' + $m + '(?:$|[\s\x22])')",
    "} | Select-Object -ExpandProperty ProcessId",
  ].join(" ");
  const { stdout } = await run(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", filter],
    { ...options, env: { ...process.env, LOOP_BROWSER_MARKER: marker } },
  );
  return stdout
    .split(/\s+/)
    .filter((pid) => /^[1-9]\d*$/.test(pid))
    .map(Number);
};

const unixProcesses = async () => {
  const { stdout } = await run("/bin/ps", ["-axww", "-o", "pid=,pgid=,stat=,args="], options);
  return stdout.split("\n").flatMap((line) => {
    const [, pid, group, state, args] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line) ?? [];
    return pid && !state?.startsWith("Z") ? [{ pid: Number(pid), group: Number(group), args }] : [];
  });
};

// Playwright starts a dedicated process group on Unix and a dedicated browser tree on Windows.
export const stopOwnedChromium = async (id: string, groups: Set<number>) => {
  const marker = chromiumMarker(id);
  if (process.platform === "win32") {
    const roots = await windowsRoots(marker);
    for (const pid of roots) {
      await run("taskkill.exe", ["/PID", String(pid), "/T", "/F"], options).catch(() => {});
    }
    return { found: roots.length > 0, remaining: (await windowsRoots(marker)).length > 0 };
  }
  const roots = (await unixProcesses()).filter(
    ({ pid, group, args }) =>
      pid === group &&
      /\/(?:Google Chrome|Microsoft Edge|chrome|msedge)\s/.test(args ?? "") &&
      args?.split(/\s+/).includes(marker),
  );
  for (const { pid } of roots) {
    groups.add(pid);
    try {
      process.kill(-pid, "SIGKILL");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }
  return {
    found: roots.length > 0,
    remaining: (await unixProcesses()).some(({ group }) => groups.has(group)),
  };
};
