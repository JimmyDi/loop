import { createRequest, retry } from "./gitee-request.ts";

export type MirrorRelease = {
  tag: string;
  commit: string;
  name: string;
  body: string;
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
  if (existing) {
    const id = validId(existing.id);
    if (existing.tag_name !== release.tag || existing.prerelease)
      throw new Error("Conflicting Gitee release");
    if (existing.name !== release.name || existing.body !== release.body) {
      await request("/" + id, { method: "PATCH", fields }, async () => undefined);
    }
  } else {
    fields.set("target_commitish", release.commit);
    validId((await request("", { method: "POST", fields }, json)).id);
  }
};

export const mirrorRelease = async (repository: string, token: string, release: MirrorRelease) => {
  const request = createRequest(repository, token);
  await retry("Gitee release metadata " + release.tag, () => ensureRelease(request, release));
};
