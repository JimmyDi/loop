import { execFileSync } from "node:child_process";
import { retry, RetryableRequestError } from "./gitee-request.ts";
import { mirrorRelease, type MirrorRelease } from "./gitee-release.ts";

const run = (command: string, args: string[]) =>
  execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

export const readRelease = (tag: string, execute = run): MirrorRelease => {
  if (!/^(desktop-)?v(\d+\.\d+\.\d+)$/.test(tag))
    throw new Error("Expected vX.Y.Z or desktop-vX.Y.Z");
  console.log("Checking GitHub release " + tag);
  const ref = "refs/tags/" + tag;
  const commit = execute("git", ["rev-parse", "--verify", ref + "^{commit}"]);
  execute("git", ["merge-base", "--is-ancestor", commit, "HEAD"]);
  const metadata = JSON.parse(
    execute("gh", ["release", "view", tag, "--json", "tagName,name,body,isDraft,isPrerelease,url"]),
  );
  if (metadata.tagName !== tag || metadata.isDraft || metadata.isPrerelease)
    throw new Error("Expected a stable GitHub release");
  return {
    tag,
    commit,
    name: metadata.name || tag,
    body: [metadata.body, "[GitHub Release](" + metadata.url + ")"].filter(Boolean).join("\n\n"),
  };
};

const sync = async () => {
  const { GITEE_USER: user, GITEE_REPO: repo, GITEE_TOKEN: token, MIRROR_TAG: tag } = process.env;
  const slug = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;
  if (!user || !repo || !slug.test(user) || !slug.test(repo) || !token)
    throw new Error("Check GITEE_USER, GITEE_REPO and GITEE_TOKEN");
  const repository = user + "/" + repo;
  const release = tag ? readRelease(tag) : undefined;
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
};

if (import.meta.main) await sync();
