import { execFileSync } from "node:child_process";
import { openAsBlob } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { retry, RetryableRequestError } from "./gitee-request.ts";
import { mirrorRelease, sha256, type MirrorRelease } from "./gitee-release.ts";

const run = (command: string, args: string[]) =>
  execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

export const installerNames = (tag: string) => {
  const match = /^(desktop-)?v(\d+\.\d+\.\d+)$/.exec(tag);
  if (!match) throw new Error("Expected vX.Y.Z or desktop-vX.Y.Z");
  if (!match[1]) return ["loop.tgz"];
  const version = match[2];
  return [
    "darwin-aarch64-Loop_" + version + "_aarch64.dmg",
    "darwin-x86_64-Loop_" + version + "_x64.dmg",
    "windows-x86_64-Loop_" + version + "_x64-setup.exe",
  ];
};

export const readRelease = async (
  tag: string,
  directory: string,
  execute = run,
): Promise<MirrorRelease> => {
  const names = installerNames(tag);
  console.log("Checking GitHub release " + tag);
  const ref = "refs/tags/" + tag;
  const commit = execute("git", ["rev-parse", "--verify", ref + "^{commit}"]);
  execute("git", ["merge-base", "--is-ancestor", commit, "HEAD"]);
  const metadata = JSON.parse(
    execute("gh", ["release", "view", tag, "--json", "tagName,name,body,isDraft,isPrerelease,url"]),
  );
  if (metadata.tagName !== tag || metadata.isDraft || metadata.isPrerelease)
    throw new Error("Expected a stable GitHub release");
  console.log("Downloading GitHub assets for " + tag);
  execute("gh", [
    "release",
    "download",
    tag,
    "--dir",
    directory,
    ...[...names, "SHA256SUMS"].flatMap((name) => ["--pattern", name]),
  ]);
  const checksums = (await readFile(join(directory, "SHA256SUMS"), "utf8")).split(/\r?\n/);
  const files = new Map<string, Blob>();
  for (const name of names) {
    const file = await openAsBlob(join(directory, name));
    if (!file.size || !checksums.includes((await sha256(file)) + "  " + name))
      throw new Error("Invalid GitHub checksum for " + name);
    console.log("GitHub SHA-256 verified for " + name + " (" + file.size + " bytes)");
    files.set(name, file);
  }
  files.set("SHA256SUMS", await openAsBlob(join(directory, "SHA256SUMS")));
  return {
    tag,
    commit,
    name: metadata.name || tag,
    body: [metadata.body, "[GitHub Release](" + metadata.url + ")"].filter(Boolean).join("\n\n"),
    files,
  };
};

const sync = async () => {
  const { GITEE_USER: user, GITEE_REPO: repo, GITEE_TOKEN: token, MIRROR_TAG: tag } = process.env;
  const slug = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;
  if (!user || !repo || !slug.test(user) || !slug.test(repo) || !token)
    throw new Error("Check GITEE_USER, GITEE_REPO and GITEE_TOKEN");
  const repository = user + "/" + repo;
  const directory = await mkdtemp(join(tmpdir(), "loop-mirror-"));
  try {
    const release = tag ? await readRelease(tag, directory) : undefined;
    const ref = tag ? "refs/tags/" + tag : "refs/heads/main";
    await retry("Push " + ref, async () => {
      try {
        run("git", [
          "-c",
          "credential.helper=",
          "-c",
          'credential.helper=!f() { if [ "$1" = get ]; then printf "username=%s\\npassword=%s\\n" "$GITEE_USER" "$GITEE_TOKEN"; fi; }; f',
          "push",
          "https://gitee.com/" + repository + ".git",
          ref + ":" + ref,
        ]);
      } catch {
        throw new RetryableRequestError("Gitee push failed for " + ref);
      }
    });
    if (release) await mirrorRelease(repository, token, release);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

if (import.meta.main) await sync();
