import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { expect, test, vi } from "vitest";

import { createBashTool } from "./bash";

test("bash uses cwd, reports failure, truncates output and cancels child processes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop-bash-test-"));
  const tool = createBashTool(dir, { permissionPreset: "workspace-write" });
  const signal = new AbortController().signal;

  try {
    expect(tool.parameters).not.toHaveProperty("properties.description");
    expect(JSON.stringify(await tool.execute({ command: "printf hello" }, signal))).toContain(
      "hello",
    );
    await expect(tool.execute({ command: "exit 4" }, signal)).rejects.toThrow("code 4");
    await expect(tool.execute({ command: "sleep 20", timeout: 0.02 }, signal)).rejects.toThrow(
      "Command timed out after 0.02s (workspace-write sandbox, network disabled)",
    );

    const large = await tool.execute({ command: "printf '%060000d' 1" }, signal);
    const text = large[0].type === "text" ? large[0].text : "";
    const outputPath = text.split("Full output: ")[1]?.slice(0, -1);

    expect(outputPath).toBeDefined();
    expect((await readFile(outputPath!, "utf8")).length).toBe(60000);
    await rm(dirname(outputPath!), { recursive: true, force: true });

    const controller = new AbortController();
    const result = tool.execute(
      { command: "echo $$ > process-id; sleep 20 & wait" },
      controller.signal,
    );
    const rejected = Promise.resolve(result).catch((error: Error) => error);

    for (let i = 0; i < 100 && !(await existsSync(join(dir, "process-id"))); i++) await sleep(5);

    const pid = Number(await readFile(join(dir, "process-id"), "utf8"));

    controller.abort(new Error("cancel test"));
    expect(((await rejected) as Error).message).toBe("cancel test");
    expect(() => process.kill(pid, 0)).toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("host timeouts distinguish buffered silence from partial output without replaying work", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop-bash-timeout-"));
  const tool = createBashTool(dir, { permissionPreset: "danger-full-access" });
  const signal = new AbortController().signal;
  try {
    const command = "printf x >> attempts; printf progress >&2; sleep 20";
    await expect(tool.execute({ command, timeout: 0.5 }, signal)).rejects.toThrow(
      /Command timed out after 0\.5s \(host access, inherited environment, no login profile\).*\n.*partial effects.*\nprogress$/,
    );
    expect(await readFile(join(dir, "attempts"), "utf8")).toBe("x");

    await expect(
      tool.execute(
        {
          command: "{ echo waiting >&2; sleep 20; } 2>&1 | tail -n 1",
          timeout: 0.5,
        },
        signal,
      ),
    ).rejects.toThrow(/Command timed out.*host access.*\n.*\nNo output captured.*buffering/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("login startup is opt-in, requires host access and preserves Bash arguments and cwd", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop bash login-"));
  const shell = join(dir, "test shell");
  const signal = new AbortController().signal;
  const tool = createBashTool(dir, { permissionPreset: "danger-full-access" });
  try {
    await writeFile(
      shell,
      [
        "#!/bin/sh",
        '[ "$1" = -lc ] || exit 1',
        "shift",
        "export LOOP_TEST_SOURCE=profile",
        "cd /",
        'exec /bin/sh -c "$@"',
      ].join("\n"),
      { mode: 0o700 },
    );
    vi.stubEnv("SHELL", shell);
    vi.stubEnv("LOOP_TEST_SOURCE", "host");
    const command = '[[ -f "test shell" ]] && printf "%s" "$LOOP_TEST_SOURCE"';
    await expect(tool.execute({ command }, signal)).resolves.toEqual([
      { type: "text", text: "host" },
    ]);
    await expect(tool.execute({ command, login: true }, signal)).resolves.toEqual([
      { type: "text", text: "profile" },
    ]);
    expect(process.env.LOOP_TEST_SOURCE).toBe("host");
    await expect(tool.execute({ command, login: "true" }, signal)).rejects.toThrow("Invalid login");
    await expect(createBashTool(dir).execute({ command, login: true }, signal)).rejects.toThrow(
      "PERMISSION_DENIED",
    );
  } finally {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  }
});
