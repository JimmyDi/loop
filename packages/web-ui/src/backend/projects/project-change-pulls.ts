import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";

import type { ProjectChangePull, ProjectChangePulls } from "../../shared/project-changes";
import { projectGit } from "./project-git";

const execute = promisify(execFile);
const remotePattern =
  /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i;

export const listProjectPulls = async (
  cwd: string,
  signal: AbortSignal,
): Promise<ProjectChangePulls> => {
  try {
    const remote = (await projectGit(cwd, ["config", "--get", "remote.origin.url"], signal)).trim();
    const match = remotePattern.exec(remote);
    if (!match) return { kind: "unsupported" };
    const [, owner, repo] = match;
    if (repo === "." || repo === "..") return { kind: "unsupported" };
    const sha = (await projectGit(cwd, ["rev-parse", "--verify", "HEAD"], signal)).trim();
    if (!/^[a-f0-9]{40}$/.test(sha)) return { kind: "unavailable" };
    const branch = (await projectGit(cwd, ["branch", "--show-current"], signal)).trim();
    const endpoint = "repos/" + owner + "/" + repo;
    const pullQuery = async (route: string) => {
      const { stdout } = await execute("gh", ["api", "--hostname", "github.com", route], {
        cwd: homedir(),
        signal,
        timeout: 12_000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
      });
      return JSON.parse(stdout) as {
        number: number;
        title: string;
        head: { label: string };
        base: { label: string };
      }[];
    };
    const results = await Promise.all([
      pullQuery(endpoint + "/commits/" + sha + "/pulls?per_page=30"),
      branch
        ? pullQuery(
            endpoint +
              "/pulls?" +
              new URLSearchParams({ state: "all", head: owner + ":" + branch, per_page: "30" }),
          )
        : [],
    ]);
    const pulls = new Map<number, ProjectChangePull>();
    for (const item of results.flat()) {
      if (!Number.isSafeInteger(item.number) || item.number < 1) continue;
      pulls.set(item.number, {
        number: item.number,
        title: item.title,
        head: item.head.label,
        base: item.base.label,
        url: "https://github.com/" + owner + "/" + repo + "/pull/" + item.number,
      });
    }
    return { kind: "ready", pulls: [...pulls.values()] };
  } catch {
    signal.throwIfAborted();
    return { kind: "unavailable" };
  }
};
