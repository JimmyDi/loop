import { spawnSync } from "node:child_process";
import { root } from "./git.ts";

const image =
  "ghcr.io/gitleaks/gitleaks:v8.24.2@sha256:b5918eb91b8d2473cec722f066abb4352e4ffdc4ec9f4283ec143aba9ec9ebc4";

export const scanSecrets = (args: string[], input?: string): boolean => {
  const options = [
    ...args,
    "--config=.gitleaks.toml",
    "--redact=100",
    "--no-banner",
    "--ignore-gitleaks-allow",
    "--exit-code=7",
  ];
  const docker = process.env.LOOP_SENSITIVE_GITLEAKS_DOCKER === "1";
  const result = docker
    ? spawnSync(
        "docker",
        [
          "run",
          "--rm",
          ...(input === undefined ? [] : ["-i"]),
          "--network=none",
          "--env",
          "GIT_CONFIG_COUNT=1",
          "--env",
          "GIT_CONFIG_KEY_0=safe.directory",
          "--env",
          "GIT_CONFIG_VALUE_0=/repo",
          "--volume",
          root + ":/repo:ro",
          "--workdir",
          "/repo",
          image,
          ...options,
        ],
        { cwd: root, stdio: ["pipe", "ignore", "ignore"], input },
      )
    : spawnSync("gitleaks", options, { cwd: root, stdio: ["pipe", "ignore", "ignore"], input });
  if (result.status !== 0 && result.status !== 7) {
    throw new Error(
      "Gitleaks could not complete. Check the local installation or Docker availability.",
    );
  }
  return result.status === 7;
};
