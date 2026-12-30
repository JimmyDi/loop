import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { readReleaseCatalog, validateContent } from "./catalog.ts";
import { createReleaseContent } from "./snapshot.ts";
import { assertDocumentationSummaries, readAuthoredSummaries } from "./summaries.ts";

const readPublishedVersions = async (root: string): Promise<Set<string>> => {
  try {
    const published = JSON.parse(
      await readFile(join(root, "releases/published.json"), "utf8"),
    ) as string[];
    return new Set(published);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
    throw error;
  }
};

export const checkReleaseSnapshot = async (root: string, version: string): Promise<void> => {
  const content = validateContent(
    JSON.parse(await readFile(join(root, "releases", version + ".json"), "utf8")),
  );
  if (!content.pages.length) throw new Error("Release documentation is required.");
  const expected = await createReleaseContent(root, version, content.summary);
  if (JSON.stringify(content) !== JSON.stringify(expected)) {
    throw new Error("Release snapshot is stale; regenerate it from the final release source.");
  }
  const authored = await readAuthoredSummaries(root);
  if (authored) {
    const snapshots = await readReleaseCatalog(root);
    const published = await readPublishedVersions(root);
    assertDocumentationSummaries(content, snapshots, published, authored);
  }
};
