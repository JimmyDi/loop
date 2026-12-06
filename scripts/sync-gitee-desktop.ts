import { createHash } from "node:crypto";
import { createReadStream, openAsBlob } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { trackGiteeUpload } from "./gitee-upload-progress.ts";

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

const uploadTimeoutMinutes = 30;
const retryableStatuses = new Set([408, 500, 502, 503, 504]);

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
    cache: "no-store",
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });

const lookupRelease = async (releases: string, tag: string): Promise<GiteeRelease | null> => {
  const response = await request(releases + "/tags/" + tag);
  if (response.ok) return response.json();
  if (response.status === 404) return null;
  throw new Error("Gitee release lookup returned HTTP " + response.status);
};

const getOrCreateRelease = async (
  releases: string,
  tag: string,
  commit: string,
  version: string,
  token: string,
): Promise<GiteeRelease | null> => {
  const existing = await lookupRelease(releases, tag);
  if (existing !== null) return existing;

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

const uploadAttachment = async (
  url: string,
  directory: string,
  filename: string,
  token: string,
) => {
  const progress = trackGiteeUpload(await openAsBlob(join(directory, filename)), filename);
  const body = new FormData();
  body.set("access_token", token);
  body.set("file", progress.file);

  let response: Response;
  try {
    response = await request(url, body, uploadTimeoutMinutes * 60_000);
    progress.response(response.status);
  } catch (error) {
    progress.failed();
    if (error instanceof DOMException && error.name === "TimeoutError") {
      return { problem: "timed out after " + uploadTimeoutMinutes + " minutes", retryable: true };
    }
    if (error instanceof TypeError) {
      return { problem: "failed before receiving an HTTP response", retryable: true };
    }
    throw error;
  } finally {
    progress.stop();
  }
  await response.body?.cancel().catch(() => {});
  if (!response.ok) {
    return {
      problem: "returned HTTP " + response.status,
      retryable: retryableStatuses.has(response.status),
    };
  }
};

const syncAttachment = async (
  releases: string,
  release: GiteeRelease,
  directory: string,
  filename: string,
  token: string,
) => {
  const url = releases + "/" + release.id + "/attach_files";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    process.stdout.write("Uploading " + filename + " to Gitee (attempt " + attempt + " of 2)\n");
    const failure = await uploadAttachment(url, directory, filename, token);
    if (!failure) return;

    const message = "Gitee upload of " + filename + " " + failure.problem;
    if (!failure.retryable) throw new Error(message);
    process.stdout.write(message + ". Checking the Gitee release before retrying.\n");
    const current = await lookupRelease(releases, release.tag_name).catch((cause: unknown) => {
      throw new Error(message + " and the release could not be confirmed", { cause });
    });
    if (current?.id !== release.id || !Array.isArray(current.assets)) {
      throw new Error(message + " and the release could not be confirmed");
    }
    if (current.assets.some((asset) => asset.name === filename)) {
      process.stdout.write(filename + " is already present on Gitee.\n");
      return;
    }
    if (attempt === 2) throw new Error(message + " after 2 attempts");
    process.stdout.write(filename + " is still missing on Gitee, retrying.\n");
  }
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
  process.stdout.write(
    "Verified installer checksums for " + tag + ". Looking up the Gitee release.\n",
  );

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
    if (existingFiles.has(filename)) {
      process.stdout.write(filename + " is already present on Gitee.\n");
      continue;
    }
    await syncAttachment(releases, release, directory, filename, token);
  }
  process.stdout.write("Gitee installer sync completed for " + tag + ".\n");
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
