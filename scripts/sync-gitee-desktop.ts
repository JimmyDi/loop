import { createHash } from "node:crypto";
import { createReadStream, openAsBlob } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

interface GiteeRelease {
  id: number;
  tag_name: string;
  prerelease: boolean;
  assets: { name: string }[];
}

interface DesktopMirrorOptions {
  repository: string | undefined;
  token: string | undefined;
  tag: string;
  commit: string;
  directory: string;
  publishedMetadata?: string;
}

const verifyInstallers = async (directory: string, installers: string[]) => {
  const checksumFile = await readFile(join(directory, "SHA256SUMS"), "utf8");
  const checksums = new Map<string, string>();
  for (const line of checksumFile.trimEnd().split("\n")) {
    const match = /^([a-f0-9]{64})  ([^\r\n]+)$/.exec(line);
    if (!match || checksums.has(match[2])) throw new Error("Invalid desktop checksum list");
    checksums.set(match[2], match[1]);
  }
  const verified = new Map<string, string>();
  for (const filename of installers) {
    const expected = checksums.get(filename);
    if (!expected) throw new Error("Desktop checksum is missing for " + filename);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(join(directory, filename))) hash.update(chunk);
    if (hash.digest("hex") !== expected)
      throw new Error("Desktop checksum mismatch for " + filename);
    verified.set(filename, expected);
  }
  verified.set("SHA256SUMS", createHash("sha256").update(checksumFile).digest("hex"));
  return verified;
};

const verifyPublishedAssets = async (
  metadataFile: string,
  tag: string,
  verified: Map<string, string>,
) => {
  const metadata = JSON.parse(await readFile(metadataFile, "utf8"));
  if (
    metadata?.tag_name !== tag ||
    metadata.draft !== false ||
    metadata.prerelease !== false ||
    !Array.isArray(metadata.assets)
  ) {
    throw new Error("Expected a published GitHub desktop release for " + tag);
  }
  const assets: { name: string; state: string; digest?: string }[] = metadata.assets;
  for (const [filename, hash] of verified) {
    const asset = assets.find((entry) => entry?.name === filename);
    if (asset?.state !== "uploaded" || asset.digest !== "sha256:" + hash) {
      throw new Error(
        filename +
          " differs from the published GitHub release. Use Sync to Gitee to backfill " +
          tag,
      );
    }
  }
};

const request = (url: string, body?: URLSearchParams | FormData, timeout = 30_000) =>
  fetch(url, {
    body,
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });

const getOrCreateRelease = async (
  releases: string,
  tag: string,
  commit: string,
  version: string,
  token: string,
): Promise<GiteeRelease | null> => {
  const lookup = await request(releases + "/tags/" + tag);
  if (lookup.ok) {
    const existing = await lookup.json();
    if (existing !== null) return existing;
  } else if (lookup.status !== 404) {
    throw new Error("Gitee release lookup returned HTTP " + lookup.status);
  }

  const response = await request(
    releases,
    new URLSearchParams({
      access_token: token,
      tag_name: tag,
      target_commitish: commit,
      name: "Loop Desktop " + version,
      body: "Installers mirrored from the corresponding Loop Desktop release on GitHub.",
      prerelease: "false",
    }),
  );
  if (!response.ok) throw new Error("Gitee release creation returned HTTP " + response.status);
  return response.json();
};

export const syncGiteeDesktop = async ({
  repository,
  tag,
  commit,
  directory,
  token,
  publishedMetadata,
}: DesktopMirrorOptions) => {
  const version = /^desktop-v(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
  if (
    !version ||
    !/^[a-f0-9]{40}$/.test(commit) ||
    !directory ||
    !token ||
    !repository ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)
  ) {
    throw new Error(
      "Gitee repository, desktop tag, commit, asset directory and token are required",
    );
  }
  const installers = [
    "darwin-aarch64-Loop_" + version + "_aarch64.dmg",
    "darwin-x86_64-Loop_" + version + "_x64.dmg",
    "windows-x86_64-Loop_" + version + "_x64-setup.exe",
  ];
  const verified = await verifyInstallers(directory, installers);
  if (publishedMetadata) await verifyPublishedAssets(publishedMetadata, tag, verified);

  const releases = "https://gitee.com/api/v5/repos/" + repository + "/releases";
  const release = await getOrCreateRelease(releases, tag, commit, version, token);
  if (
    release?.tag_name !== tag ||
    !Number.isSafeInteger(release.id) ||
    release.id <= 0 ||
    !Array.isArray(release.assets) ||
    release.prerelease
  ) {
    throw new Error("Invalid Gitee desktop release");
  }
  const existingFiles = new Set(release.assets.map((asset) => asset.name));
  for (const filename of verified.keys()) {
    if (existingFiles.has(filename)) continue;
    const body = new FormData();
    body.set("access_token", token);
    body.set("file", await openAsBlob(join(directory, filename)), filename);
    process.stdout.write("Uploading " + filename + " to Gitee\n");
    const response = await request(releases + "/" + release.id + "/attach_files", body, 300_000);
    if (!response.ok)
      throw new Error("Gitee upload of " + filename + " returned HTTP " + response.status);
    await response.body?.cancel();
  }
};

if (import.meta.main) {
  const [, , tag, commit, directory, publishedMetadata] = process.argv;
  await syncGiteeDesktop({
    repository: process.env.GITEE_REPO,
    token: process.env.GITEE_TOKEN,
    tag,
    commit,
    directory,
    publishedMetadata,
  });
}
