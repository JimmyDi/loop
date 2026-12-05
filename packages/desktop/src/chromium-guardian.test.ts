import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { expect, test } from "vitest";

test.runIf(process.env.LOOP_TEST_CHROMIUM === "1" && process.platform !== "win32")(
  "terminates Chromium after the supervisor pipe closes even when the backend is suspended",
  async () => {
    const entry = new URL("./chromium-guard.ts", import.meta.url).href;
    const code = [
      "import { createChromiumGuard } from " + JSON.stringify(entry) + ";",
      'const owner = createChromiumGuard(new URL("./chromium-guardian.ts", ' +
        JSON.stringify(entry) +
        "), { supervisorPipe: 4, execArgv: process.execArgv.slice(0, 2) });",
      'await owner.launch("headless");',
      "setInterval(() => {}, 1000);",
      'console.log("browser-ready");',
    ].join("\n");
    const backend = spawn(
      process.execPath,
      ["--import", import.meta.resolve("tsx"), "--input-type=module", "--eval", code],
      { stdio: ["ignore", "pipe", "pipe", "ignore", "pipe"] },
    );
    const exited = once(backend, "exit");
    let diagnostic = "";
    backend.stderr?.setEncoding("utf8").on("data", (chunk) => {
      diagnostic += chunk;
    });
    const stdout = createInterface({ input: backend.stdout! });
    const messages: string[] = [];
    stdout.on("line", (line) => messages.push(line));
    try {
      await expect.poll(() => messages, { timeout: 12_000 }).toContain("browser-ready");
      backend.kill("SIGSTOP");
      (backend.stdio[4] as NodeJS.WritableStream).end();
      await expect
        .poll(() => diagnostic, { timeout: 9_000 })
        .toContain('"event":"exited","cause":"supervisor-disconnected"');
      expect(diagnostic).toContain('"event":"forced-exit","cause":"supervisor-disconnected"');
      await expect.poll(() => backend.signalCode, { timeout: 8_000 }).toBe("SIGKILL");
      expect(diagnostic).toContain('"event":"forced-backend-exit"');
    } finally {
      backend.kill("SIGCONT");
      backend.kill("SIGKILL");
      await exited;
      stdout.close();
    }
  },
  25_000,
);
