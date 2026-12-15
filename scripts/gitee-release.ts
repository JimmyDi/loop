import { createHash } from "node:crypto";
import { createRequest, retry } from "./gitee-request.ts";

export type MirrorRelease = {
  tag: string;
  commit: string;
  name: string;
  body: string;
  files: Map<string, Blob>;
};

type Attachment = { id: number; name: string; size: number };

export const sha256 = async (file: Blob | Response, progress?: (bytes: number) => void) => {
  const hash = createHash("sha256");
  const reader = (file instanceof Response ? file.body : file.stream())?.getReader();
  if (!reader) throw new Error("Missing attachment body");
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    hash.update(chunk.value);
    progress?.(chunk.value.byteLength);
  }
  return hash.digest("hex");
};

const validId = (id: number) => {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid Gitee ID");
  return id;
};

type Request = ReturnType<typeof createRequest>;

const json = (response: Response) => response.json();

const ensureRelease = async (request: Request, release: MirrorRelease) => {
  const existing = await request(
    "/tags/" + release.tag,
    { allowMissing: true },
    async (response) => (response.ok ? response.json() : undefined),
  );
  const fields = new URLSearchParams({
    tag_name: release.tag,
    name: release.name,
    body: release.body,
    prerelease: "false",
  });
  let id: number;
  if (existing) {
    id = validId(existing.id);
    if (existing.tag_name !== release.tag || existing.prerelease)
      throw new Error("Conflicting Gitee release");
    if (existing.name !== release.name || existing.body !== release.body) {
      await request("/" + id, { method: "PATCH", fields }, async () => undefined);
    }
  } else {
    fields.set("target_commitish", release.commit);
    id = validId((await request("", { method: "POST", fields }, json)).id);
  }

  return "/" + id + "/attach_files";
};

const findAttachment = async (request: Request, path: string, name: string) => {
  let found: Attachment | undefined;
  for (let page = 1; ; page++) {
    const items: Attachment[] = await request(path + "?per_page=100&page=" + page, {}, json);
    if (!Array.isArray(items)) throw new Error("Invalid Gitee attachment list");
    for (const item of items) {
      if (item.name !== name) continue;
      if (found) throw new Error("Duplicate Gitee attachment " + name);
      found = item;
    }
    if (items.length < 100) return found;
  }
};

const mirrorFile = async (request: Request, path: string, name: string, file: Blob) => {
  console.log("Attachment " + name + " (" + file.size + " bytes)");
  const expected = await sha256(file);
  const attachment = await retry("Resolve attachment " + name, async (): Promise<Attachment> => {
    // A timeout can occur after the server saved the file. Check before every upload.
    const existing = await findAttachment(request, path, name);
    if (existing) {
      console.log("Reusing existing Gitee attachment " + name);
      return existing;
    }
    return request(path, { method: "POST", transfer: { name, file, upload: true } }, json);
  });
  if (attachment.name !== name || Number(attachment.size) !== file.size) {
    throw new Error("Unexpected Gitee attachment metadata for " + name);
  }
  const download = path + "/" + validId(attachment.id) + "/download";
  const actual = await retry("Verify " + name, () =>
    request(download, { transfer: { name, file, upload: false } }, sha256),
  );
  if (actual !== expected)
    throw new Error("Refusing to replace conflicting Gitee attachment " + name);
  console.log("SHA-256 verified for " + name);
};

export const mirrorRelease = async (repository: string, token: string, release: MirrorRelease) => {
  const request = createRequest(repository, token);
  const path = await retry("Gitee release " + release.tag, () => ensureRelease(request, release));
  const failed: string[] = [];
  for (const [name, file] of release.files) {
    try {
      await mirrorFile(request, path, name, file);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "unknown failure";
      console.error("Attachment failed " + name + " — " + reason);
      failed.push(name + " (" + reason + ")");
    }
  }
  if (failed.length) throw new Error("Gitee attachments failed: " + failed.join(", "));
  console.log("Verified all " + release.files.size + " attachments for " + release.tag);
};
