import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdtemp, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const native = resolve(import.meta.dirname, "../src-tauri");
const executable = process.platform === "win32" ? "Loop.exe" : "Loop";

// Cargo owns its output. Run a private copy so the next build can link on Windows too.
export const buildNative = async (directory: string, signal?: AbortSignal) => {
  const env = { ...process.env };
  delete env.LOOP_DESKTOP_TOKEN;
  const child = spawn(
    "cargo",
    ["build", "--locked", "--bin", "Loop", "--message-format=json-render-diagnostics"],
    {
      cwd: native,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      signal,
    },
  );
  let diagnostic = "";
  let binary: string | undefined;
  child.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
    diagnostic = (diagnostic + chunk.toString()).slice(-6000);
  });
  // stdout of the development supervisor is reserved for the native IPC protocol.
  const output = createInterface({ input: child.stdout });
  output.on("line", (line) => {
    if (!line.startsWith("{")) return;
    try {
      const artifact = JSON.parse(line);
      if (
        artifact.reason === "compiler-artifact" &&
        artifact.target?.name === "Loop" &&
        typeof artifact.executable === "string"
      )
        binary = artifact.executable;
    } catch {
      /* Non-JSON toolchain output is not a build artifact. */
    }
  });
  const [code] = await once(child, "close");
  if (code !== 0 || !binary)
    throw new Error(diagnostic.trim() || "Cargo did not produce the Loop executable");
  signal?.throwIfAborted();
  await copyFile(binary, join(directory, "staged"));
};

export const publishNative = (directory: string) =>
  rename(join(directory, "staged"), join(directory, "next"));

export const runDevelopmentApp = async (desktop: string, sideBySide: boolean) => {
  const directory = await mkdtemp(join(desktop, ".tools", "dev-app-"));
  const active = join(directory, executable);
  // Use the same debug configuration for the initial build and every replacement.
  process.env.TAURI_CONFIG = JSON.stringify({
    ...(sideBySide && { identifier: "com.codewithloop.desktop.dev", productName: "Loop Dev" }),
    bundle: { resources: [] },
  });
  process.env.LOOP_DESKTOP_DEV_NODE = process.execPath;
  process.env.LOOP_DESKTOP_DEV_BUILD = directory;
  if (sideBySide) process.env.LOOP_DATA_DIR = resolve(desktop, "../../.tools/loop-dev-data");
  try {
    await buildNative(directory);
    await publishNative(directory);
    for (;;) {
      try {
        await rename(join(directory, "next"), active);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
      const child = spawn(active, [], { cwd: native, stdio: "inherit" });
      const [code] = await once(child, "exit");
      if (code !== 0) {
        process.exitCode = code ?? 1;
        return;
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
};
