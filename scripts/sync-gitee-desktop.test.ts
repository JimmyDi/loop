import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { syncGiteeDesktop } from "./sync-gitee-desktop.ts";

const tag = "desktop-v1.2.3";
const commit = "a".repeat(40);
const token = "synthetic-token";
const release = { id: 42, tag_name: tag, prerelease: false };
const installers = [
  "darwin-aarch64-Loop_1.2.3_aarch64.dmg",
  "darwin-x86_64-Loop_1.2.3_x64.dmg",
  "windows-x86_64-Loop_1.2.3_x64-setup.exe",
];
const fetchMock = vi.fn<typeof fetch>();
let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "loop-gitee-desktop-"));
  const checksums = [];
  for (const name of installers) {
    await writeFile(join(directory, name), name);
    const hash = createHash("sha256").update(name).digest("hex");
    checksums.push(hash + "  " + name);
  }
  await writeFile(join(directory, "SHA256SUMS"), checksums.join("\n") + "\n");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true });
});

const mirror = (publishedMetadata?: string) =>
  syncGiteeDesktop({
    repository: "example/loop",
    tag,
    commit,
    directory,
    token,
    publishedMetadata,
  });

const writePublishedMetadata = async (changedFilename?: string) => {
  const assets = await Promise.all(
    [...installers, "SHA256SUMS"].map(async (name) => {
      const contents =
        name === changedFilename ? "other build" : await readFile(join(directory, name));
      const hash = createHash("sha256").update(contents).digest("hex");
      return { name, state: "uploaded", digest: "sha256:" + hash };
    }),
  );
  const path = join(directory, "published-release.json");
  await writeFile(path, JSON.stringify({ tag_name: tag, draft: false, prerelease: false, assets }));
  return path;
};

const uploadedFiles = () =>
  fetchMock.mock.calls.flatMap(([, options]) => {
    if (!(options?.body instanceof FormData)) return [];
    expect(options.body.get("access_token")).toBe(token);
    const file = options.body.get("file");
    expect(file).toBeInstanceOf(File);
    return [(file as File).name];
  });

test("creates a missing release at the published commit and uploads installers before checksums", async () => {
  fetchMock.mockResolvedValueOnce(Response.json(null));
  fetchMock.mockResolvedValueOnce(Response.json({ ...release, assets: [] }, { status: 201 }));
  fetchMock.mockImplementation(async () => new Response(null, { status: 201 }));

  await mirror(await writePublishedMetadata());

  const [url, options] = fetchMock.mock.calls[1];
  expect(url).toBe("https://gitee.com/api/v5/repos/example/loop/releases");
  expect(options?.redirect).toBe("error");
  const body = options?.body as URLSearchParams;
  expect(body.get("tag_name")).toBe(tag);
  expect(body.get("target_commitish")).toBe(commit);
  expect(uploadedFiles()).toEqual([...installers, "SHA256SUMS"]);
});

test("resumes a partial mirror and reports an exhausted retry", async () => {
  const partial = { ...release, assets: [{ name: installers[0] }] };
  fetchMock.mockResolvedValueOnce(Response.json(partial));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    fetchMock.mockResolvedValueOnce(Response.json(partial));
  }

  await expect(mirror()).rejects.toThrow(
    "Gitee upload of " + installers[1] + " returned HTTP 503 after 2 attempts",
  );
  expect(uploadedFiles()).toEqual([installers[1], installers[1]]);
});

test("continues without reuploading an attachment Gitee saved before the request timed out", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ...release, assets: [{ name: installers[0] }] }));
  fetchMock.mockRejectedValueOnce(new DOMException("Request timed out", "TimeoutError"));
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...release,
      assets: [...installers.slice(0, 2)].map((name) => ({ name })),
    }),
  );
  fetchMock.mockImplementation(async () => new Response(null, { status: 201 }));

  await mirror();

  expect(uploadedFiles()).toEqual([installers[1], installers[2], "SHA256SUMS"]);
});

test("reports a rejected attachment without retrying it", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ ...release, assets: [{ name: installers[0] }] }));
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 413 }));

  await expect(mirror()).rejects.toThrow("Gitee upload of " + installers[1] + " returned HTTP 413");
  expect(uploadedFiles()).toEqual([installers[1]]);
});

test("rejects a changed installer before mutating Gitee", async () => {
  await writeFile(join(directory, installers[1]), "changed installer");

  await expect(mirror()).rejects.toThrow("Desktop checksum mismatch for " + installers[1]);
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([installers[0], "SHA256SUMS"])(
  "rejects a rebuilt release when the published digest for %s differs",
  async (name) => {
    await expect(mirror(await writePublishedMetadata(name))).rejects.toThrow(
      name + " differs from the published GitHub release. Use Sync to Gitee to backfill " + tag,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
