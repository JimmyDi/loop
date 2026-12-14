import { compareVersions } from "../../scripts/release-content/catalog.ts";
import type { ReleaseContent } from "../../scripts/release-content/types.ts";

export const resolveDocumentationSummaries = (
  release: ReleaseContent,
  snapshots: readonly ReleaseContent[],
  publishedVersions: ReadonlySet<string>,
  authored: ReadonlyMap<string, ReadonlyMap<string, string>>,
): Map<string, string> => {
  const resolved = new Map<string, string>();
  const pending = new Map(release.pages.map((page) => [page.slug, page]));

  for (const [slug, summary] of authored.get(release.version) ?? []) {
    if (summary && pending.delete(slug)) resolved.set(slug, summary);
  }
  if (!pending.size) return resolved;

  const earlier = snapshots
    .filter(
      ({ version }) =>
        publishedVersions.has(version) &&
        authored.has(version) &&
        compareVersions(version, release.version) < 0,
    )
    .sort((left, right) => compareVersions(right.version, left.version));

  for (const snapshot of earlier) {
    const summaries = authored.get(snapshot.version);
    for (const page of snapshot.pages) {
      const current = pending.get(page.slug);
      const summary = summaries?.get(page.slug);
      if (
        current &&
        summary &&
        current.title === page.title &&
        current.markdown === page.markdown
      ) {
        resolved.set(page.slug, summary);
        pending.delete(page.slug);
      }
    }
    if (!pending.size) break;
  }

  return resolved;
};
