import { execFile } from "node:child_process";
import { freemem, totalmem } from "node:os";
import { promisify } from "node:util";

const run = promisify(execFile);
const pollMs = 10_000;

export const browserMemoryPressure = async (): Promise<boolean> => {
  if (process.platform === "darwin") {
    const { stdout } = await run(
      "/usr/sbin/sysctl",
      ["-n", "kern.memorystatus_vm_pressure_level"],
      {
        timeout: 2_000,
      },
    );
    return ["2", "4"].includes(stdout.trim());
  }
  if (process.platform === "win32") return freemem() < Math.max(512 * 2 ** 20, totalmem() * 0.04);
  return false;
};

export const watchBrowserMemory = (
  oldestIdle: () => string | undefined,
  release: (id: string) => Promise<void>,
  pressured: () => Promise<boolean>,
) => {
  let stopped = false;
  let checking = false;
  const timer = setInterval(async () => {
    if (checking || oldestIdle() === undefined) return;
    checking = true;
    try {
      if (!(await pressured()) || stopped) return;
      const id = oldestIdle();
      if (id !== undefined) await release(id);
    } catch {
      // The normal idle timeout remains in effect if pressure cannot be read.
    } finally {
      checking = false;
    }
  }, pollMs).unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
};
