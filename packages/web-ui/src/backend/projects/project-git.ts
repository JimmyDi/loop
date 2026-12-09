import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);

export const gitErrorCode = (error: unknown): unknown =>
  error && typeof error === "object" && "code" in error ? error.code : undefined;

const runGit = async (
  cwd: string,
  args: string[],
  signal: AbortSignal,
  maxBuffer: number,
  config: string[] = [],
): Promise<string> => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)),
  );
  const { stdout } = await execute(
    "git",
    [
      "--no-optional-locks",
      "--literal-pathspecs",
      "-c",
      "core.fsmonitor=false",
      ...config,
      ...args,
    ],
    { cwd, env: { ...env, LC_ALL: "C" }, signal, maxBuffer, timeout: 15_000, windowsHide: true },
  );
  return stdout;
};

export const projectGit = async (
  cwd: string,
  args: string[],
  signal: AbortSignal,
  maxBuffer = 8 * 1024 * 1024,
) => {
  if (args[0] !== "status" && args[0] !== "diff") return runGit(cwd, args, signal, maxBuffer);
  let keys = "";
  try {
    keys = await runGit(
      cwd,
      [
        "config",
        "--null",
        "--name-only",
        "--get-regexp",
        "^filter[.].+[.](clean|process|required)$",
      ],
      signal,
      maxBuffer,
    );
  } catch (error) {
    signal.throwIfAborted();
    if (
      gitErrorCode(error) !== 1 ||
      !(error instanceof Error) ||
      !("stderr" in error) ||
      error.stderr
    )
      throw error;
  }
  const config = [...new Set(keys.split("\0").filter(Boolean))].flatMap((key) => [
    "-c",
    key + (key.endsWith(".required") ? "=false" : "="),
  ]);
  return runGit(cwd, args, signal, maxBuffer, config);
};

export const projectGitPrefix = async (cwd: string, signal: AbortSignal) => {
  try {
    return {
      prefix: (await projectGit(cwd, ["rev-parse", "--show-prefix"], signal)).replace(/\r?\n$/, ""),
    };
  } catch (error) {
    signal.throwIfAborted();
    if (gitErrorCode(error) === "ENOENT") return { kind: "git-unavailable" } as const;
    if (
      error instanceof Error &&
      "stderr" in error &&
      String(error.stderr).includes("not a git repository")
    ) {
      return { kind: "not-repository" } as const;
    }
    throw error;
  }
};

export const trackedDiffArgs = [
  "diff",
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--find-renames",
  "--relative",
  "--ignore-submodules=dirty",
];
