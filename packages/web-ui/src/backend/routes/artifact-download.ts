import { constants } from "node:fs";
import { open } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { PassThrough, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { SessionManager } from "@loop/coding-agent";
import { pack } from "tar-stream";

import { MAX_ARTIFACT_REFS } from "../../shared/artifacts";
import { HttpError } from "../http/errors";

export const openArtifactFile = (file: string) =>
  open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => {
    throw new HttpError(404, "file_not_found");
  });

type ArchiveEntry = { file: FileHandle; name: string; size: number };

const archiveName = (name: string, used: Set<string>) => {
  const base = name.replace(/[<>:"|?*]/g, "_").replace(/[. ]+$/, "") || "artifact";
  let result = base;
  for (let index = 2; used.has(result.toLowerCase()); index++) result = index + "-" + base;
  used.add(result.toLowerCase());
  return result;
};

const archiveEntry = async (manager: SessionManager, id: string, used: Set<string>) => {
  const record = manager.getHeader().artifacts?.find((artifact) => artifact.id === id);
  const path = record && (await manager.artifactFile(id)?.catch(() => undefined));
  if (!record || !path) throw new HttpError(404, "file_not_found");
  const file = await openArtifactFile(path);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 512 * 1024 * 1024) throw new HttpError(404, "file_not_found");
    return { file, name: archiveName(record.name, used), size: stat.size };
  } catch (error) {
    await file.close();
    throw error;
  }
};

export const downloadArtifactArchive = async (manager: SessionManager, ids: string[]) => {
  if (ids.length < 2 || ids.length > MAX_ARTIFACT_REFS || new Set(ids).size !== ids.length)
    throw new HttpError(400, "invalid_artifacts");
  const entries: ArchiveEntry[] = [];
  const names = new Set<string>();
  const close = () => Promise.allSettled(entries.map(({ file }) => file.close()));
  try {
    for (const id of ids) entries.push(await archiveEntry(manager, id, names));
  } catch (error) {
    await close();
    throw error;
  }

  const archive = pack();
  const output = new PassThrough();
  const response = new Response(Readable.toWeb(output) as ReadableStream<Uint8Array>, {
    headers: {
      "Content-Type": "application/x-tar",
      "Content-Disposition": 'attachment; filename="artifacts.tar"',
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
  // The response observes stream errors through the native bridge, including cancellation.
  void pipeline(archive, output).catch(() => {});
  const write = async () => {
    try {
      for (const { file, name, size } of entries) {
        await pipeline(file.createReadStream({ autoClose: false }), archive.entry({ name, size }));
      }
      archive.finalize();
    } catch (error) {
      archive.destroy(error instanceof Error ? error : new Error("Artifact download failed"));
    } finally {
      await close();
    }
  };
  void write();
  return response;
};
