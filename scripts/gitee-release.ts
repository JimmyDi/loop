import { createHash } from "node:crypto";

export type MirrorRelease = {
  tag: string;
  commit: string;
  name: string;
  body: string;
  files: Map<string, Blob>;
};

type Attachment = { id: number; name: string; size: number };

export const sha256 = async (file: Blob | Response) => {
  const hash = createHash("sha256");
  const reader = (file instanceof Response ? file.body : file.stream())?.getReader();
  if (!reader) throw new Error("Missing attachment body");
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    hash.update(chunk.value);
  }
  return hash.digest("hex");
};

const validId = (id: number) => {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid Gitee ID");
  return id;
};

export const mirrorRelease = async (repository: string, token: string, release: MirrorRelease) => {
  const request = async (path: string, method = "GET", body?: BodyInit) => {
    const response = await fetch(
      "https://gitee.com/api/v5/repos/" + repository + "/releases" + path,
      {
        method,
        body,
        headers: { Authorization: "Bearer " + token },
        redirect: method === "GET" ? "follow" : "error",
        signal: AbortSignal.timeout(300_000),
      },
    );
    if (!response.ok && !(response.status === 404 && path.startsWith("/tags/"))) {
      throw new Error("Gitee " + method + " " + path + " failed with HTTP " + response.status);
    }
    return response;
  };

  const lookup = await request("/tags/" + release.tag);
  const existing = lookup.ok ? await lookup.json() : undefined;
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
      await request("/" + id, "PATCH", fields);
    }
  } else {
    fields.set("target_commitish", release.commit);
    id = validId((await (await request("", "POST", fields)).json()).id);
  }

  const path = "/" + id + "/attach_files";
  const attachments = new Map<string, Attachment>();
  for (let page = 1; ; page++) {
    const items: Attachment[] = await (await request(path + "?per_page=100&page=" + page)).json();
    if (!Array.isArray(items)) throw new Error("Invalid Gitee attachment list");
    for (const item of items) {
      if (attachments.has(item.name)) throw new Error("Duplicate Gitee attachment");
      attachments.set(item.name, item);
    }
    if (items.length < 100) break;
  }
  for (const [name, file] of release.files) {
    let attachment = attachments.get(name);
    if (!attachment) {
      const form = new FormData();
      form.set("file", file, name);
      const upload = await request(path, "POST", form);
      attachment = (await upload.json()) as Attachment;
    }
    if (attachment.name !== name || Number(attachment.size) !== file.size) {
      throw new Error("Unexpected Gitee attachment metadata for " + name);
    }
    const response = await request(path + "/" + validId(attachment.id) + "/download");
    if ((await sha256(response)) !== (await sha256(file))) {
      throw new Error("Refusing to replace conflicting Gitee attachment " + name);
    }
  }
};
