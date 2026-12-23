import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { expect, test, vi } from "vitest";

import { runDevelopmentApp } from "./development-native";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

test("runs staged copies, relaunches only on handoff, and cleans up after a normal quit", async () => {
  const desktop = await mkdtemp(join(tmpdir(), "loop-launch-"));
  const binary = join(desktop, "app");
  const launches: string[] = [];
  const keys = ["TAURI_CONFIG", "LOOP_DESKTOP_DEV_NODE", "LOOP_DESKTOP_DEV_BUILD", "LOOP_DATA_DIR"];
  for (const key of keys) vi.stubEnv(key, process.env[key]);
  try {
    await mkdir(join(desktop, ".tools"));
    await writeFile(binary, "first");
    vi.mocked(spawn).mockImplementation((command) => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stderr: new PassThrough(),
      });
      queueMicrotask(async () => {
        try {
          if (command === "cargo") {
            child.stdout.end(
              JSON.stringify({
                reason: "compiler-artifact",
                target: { name: "Loop" },
                executable: binary,
              }) + "\n",
            );
            child.emit("close", 0);
            return;
          }
          launches.push(await readFile(command, "utf8"));
          if (launches.length === 1)
            await writeFile(join(process.env.LOOP_DESKTOP_DEV_BUILD!, "next"), "second");
          child.emit("exit", 0);
        } catch (error) {
          child.emit("error", error);
        }
      });
      return child as unknown as ReturnType<typeof spawn>;
    });
    await runDevelopmentApp(desktop, true);
    expect(launches).toEqual(["first", "second"]);
    expect(JSON.parse(process.env.TAURI_CONFIG!).productName).toBe("Loop Dev");
    expect(await readdir(join(desktop, ".tools"))).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    await rm(desktop, { recursive: true, force: true });
  }
});
