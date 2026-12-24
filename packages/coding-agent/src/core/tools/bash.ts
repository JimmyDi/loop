import { spawn } from "node:child_process";
import { open } from "node:fs/promises";
import { once } from "node:events";
import which from "which";
import { isAbsolute, join } from "node:path";
import { tmpdir, userInfo } from "node:os";
import { mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { closeSync, openSync } from "node:fs";

import type { PermissionTool } from "../approvals/tool-approvals";
import { PermissionError } from "../permissions/permission-error";
import { PermissionPolicy } from "../permissions/policy";
import { approveShell } from "../permissions/shell-approval";
import type { PermissionPreset, ToolPermissionOptions } from "../permissions/types";
import { sandboxEnvironment } from "../sandbox/environment";
import { createSandboxLauncher, SandboxUnavailableError } from "../sandbox/launcher";
import { MAX_BYTES, truncate } from "./truncate";

const bashArguments = (bash: string, command: string, cwd: string, login: boolean): string[] => {
  const argv = [bash, "--noprofile", "--norc", "-c", command];
  if (!login) return argv;

  const shell = process.env.SHELL || userInfo().shell || bash;
  if (!isAbsolute(shell)) throw new Error("Login shell requires an absolute executable path");
  // Keep the command out of the startup script and restore cwd if a profile changed it.
  return [shell, "-lc", 'cd -- "$1" && shift && exec "$@"', "loop", cwd, ...argv];
};

const timeoutMessage = (
  seconds: number,
  preset: PermissionPreset,
  login: boolean,
  output: string,
): string => {
  const scope =
    preset === "danger-full-access"
      ? "host access, " +
        (login ? "login shell requested" : "inherited environment, no login profile")
      : preset + " sandbox, network disabled";
  return [
    "Command timed out after " + seconds + "s (" + scope + ").",
    "The time limit alone does not identify the cause. Check for partial effects before retrying.",
    output ||
      "No output captured. Quiet modes and buffering pipelines can hide progress. Use separate steps with visible diagnostics.",
  ].join("\n");
};

export const createBashTool = (
  cwd: string,
  options: ToolPermissionOptions | PermissionPolicy = {},
): PermissionTool => {
  const permissions =
    options instanceof PermissionPolicy ? options : new PermissionPolicy(cwd, options);
  const sandboxLaunch = createSandboxLauncher();
  return {
    name: "bash",
    description:
      "Run Bash in the working directory. The tool keeps the output tail automatically. Restricted commands have no network. When host access is needed under a restricted preset, request require_escalated with a justification before execution. Approval applies only to this call.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        timeout: {
          type: "number",
          minimum: 0.01,
          description:
            "Optional time limit in seconds for the entire command. Allow time for downloads, retries and builds.",
        },
        login: {
          type: "boolean",
          description:
            "Run a non-interactive login shell before Bash only when profile exports such as proxy settings are needed. Requires host access. Defaults to false.",
        },
        sandbox_permissions: { type: "string", enum: ["use_default", "require_escalated"] },
        justification: {
          type: "string",
          minLength: 1,
          description:
            "Briefly explain why this command needs host access in one sentence in the user's language.",
        },
      },
      required: ["command"],
    },
    async execute(args, signal, approval) {
      signal.throwIfAborted();
      args = structuredClone(args);
      if (
        args.timeout !== undefined &&
        (typeof args.timeout !== "number" || !Number.isFinite(args.timeout) || args.timeout < 0.01)
      ) {
        throw new Error("Invalid command timeout");
      }
      if (args.login !== undefined && typeof args.login !== "boolean") {
        throw new Error("Invalid login option");
      }
      const login = args.login === true;
      const escalated = await approveShell(permissions, args, signal, approval);
      signal.throwIfAborted();

      const directory = await mkdtemp(join(tmpdir(), "loop-bash-"));
      const path = join(directory, "output.txt");
      let keep = false;

      try {
        const temporary = join(await realpath(directory), "work");
        await mkdir(temporary);
        const resolved = await permissions.resolve(escalated ? undefined : temporary);
        const policy = escalated
          ? { ...resolved, preset: "danger-full-access" as const }
          : resolved;
        const confined = policy.preset !== "danger-full-access";
        if (login && confined) throw new PermissionError("Login startup requires host access");
        const bash = confined
          ? await which("bash", { path: "/bin:/usr/bin", nothrow: true })
          : await which("bash", { nothrow: true });
        if (!bash) throw new SandboxUnavailableError("Bash is unavailable");
        const launch = await sandboxLaunch(
          bashArguments(bash, String(args.command), policy.workspaceRoot, login),
          policy,
          signal,
        );
        signal.throwIfAborted();
        const fd = openSync(path, "wx", 0o600);
        let child: ReturnType<typeof spawn>;
        try {
          child = spawn(launch.argv[0]!, launch.argv.slice(1), {
            cwd: policy.workspaceRoot,
            detached: true,
            stdio: ["ignore", fd, fd],
            env: confined ? sandboxEnvironment(temporary) : process.env,
          });
        } catch (error) {
          if (confined) throw new SandboxUnavailableError("Sandbox launch failed");
          throw error;
        } finally {
          closeSync(fd);
        }

        const kill = (kind: NodeJS.Signals) => {
          try {
            if (child.pid !== undefined) process.kill(-child.pid, kind);
          } catch (error) {
            // Bubblewrap starts a new session; terminate the wrapper as well.
            if (child.exitCode === null || (error as NodeJS.ErrnoException).code !== "ESRCH")
              child.kill(kind);
          }
        };
        let timedOut = false;
        let force: ReturnType<typeof setTimeout> | undefined;
        const cancel = () => {
          kill("SIGTERM");
          force ??= setTimeout(() => kill("SIGKILL"), 150);
        };
        const timer =
          args.timeout === undefined
            ? undefined
            : setTimeout(() => {
                timedOut = true;
                cancel();
              }, Number(args.timeout) * 1000);

        signal.addEventListener("abort", cancel, { once: true });

        if (signal.aborted) cancel();

        let code: number;

        try {
          const [exitCode, exitSignal] = await once(child, "close");
          code = exitCode ?? (exitSignal === "SIGINT" ? 130 : 143);
        } finally {
          clearTimeout(timer);
          clearTimeout(force);
          signal.removeEventListener("abort", cancel);
          kill("SIGKILL");
        }

        signal.throwIfAborted();

        const size = (await stat(path)).size;
        const file = await open(path, "r");
        let text: string;
        try {
          const buffer = Buffer.alloc(Math.min(size, MAX_BYTES * 2));
          const { bytesRead } = await file.read(
            buffer,
            0,
            buffer.length,
            Math.max(0, size - buffer.length),
          );
          text = buffer.subarray(0, bytesRead).toString("utf8");
        } finally {
          await file.close();
        }
        const output = truncate(text, true);

        keep = size > Buffer.byteLength(output);

        const result = output + (keep ? "\n[Output truncated. Full output: " + path + "]" : "");

        if (timedOut) {
          throw new Error(timeoutMessage(Number(args.timeout), policy.preset, login, result));
        }

        if (code !== 0)
          throw new Error(
            "Command exited with code " +
              code +
              (confined ? " under " + policy.preset + " sandbox; no automatic retry" : "") +
              "\n" +
              result,
          );

        return [{ type: "text", text: result || "(no output)" }];
      } finally {
        await rm(join(directory, "work"), { recursive: true, force: true });
        if (!keep) await rm(directory, { recursive: true, force: true });
      }
    },
  };
};
