import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { compareVersions } from "./catalog.ts";
import type { ReleaseContent } from "./types.ts";

export const DOCUMENTATION_SUMMARY_PATTERN = /^[A-Z].{38,148}\.$/;

export type AuthoredDocumentationSummaries = ReadonlyMap<string, ReadonlyMap<string, string>>;

export type DocumentationSummaryReport = {
  resolved: Map<string, string>;
  missing: string[];
  invalid: string[];
  duplicates: string[];
};

export const parseAuthoredSummaries = (
  raw: Record<string, Record<string, string>>,
): Map<string, Map<string, string>> =>
  new Map(Object.entries(raw).map(([version, pages]) => [version, new Map(Object.entries(pages))]));

export const readAuthoredSummaries = async (
  root: string,
): Promise<Map<string, Map<string, string>> | undefined> => {
  try {
    const raw = JSON.parse(
      await readFile(join(root, "website/content/docs/summaries.json"), "utf8"),
    ) as Record<string, Record<string, string>>;
    return parseAuthoredSummaries(raw);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
};

export const resolveDocumentationSummaries = (
  release: ReleaseContent,
  snapshots: readonly ReleaseContent[],
  publishedVersions: ReadonlySet<string>,
  authored: AuthoredDocumentationSummaries,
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

export const validateDocumentationSummaries = (
  release: ReleaseContent,
  snapshots: readonly ReleaseContent[],
  publishedVersions: ReadonlySet<string>,
  authored: AuthoredDocumentationSummaries,
): DocumentationSummaryReport => {
  const resolved = resolveDocumentationSummaries(release, snapshots, publishedVersions, authored);
  const missing: string[] = [];
  const invalid: string[] = [];
  const duplicates: string[] = [];
  const seen = new Map<string, string>();

  for (const { slug } of release.pages) {
    const summary = resolved.get(slug);
    if (!summary) {
      missing.push(slug);
      continue;
    }
    if (!DOCUMENTATION_SUMMARY_PATTERN.test(summary)) invalid.push(slug);
    const first = seen.get(summary);
    if (first) duplicates.push(`${slug} (same as ${first})`);
    else seen.set(summary, slug);
  }

  return { resolved, missing, invalid, duplicates };
};

export const formatDocumentationSummaryIssues = (
  version: string,
  report: Pick<DocumentationSummaryReport, "missing" | "invalid" | "duplicates">,
): string | undefined => {
  const sections: string[] = [];
  if (report.missing.length) {
    sections.push(
      `Missing documentation summaries for ${version} in website/content/docs/summaries.json:\n` +
        report.missing.map((slug) => `- ${slug}`).join("\n"),
    );
  }
  if (report.invalid.length) {
    sections.push(
      `Invalid documentation summaries for ${version} (must start with an uppercase letter, end with '.', and be 40-150 chars):\n` +
        report.invalid.map((slug) => `- ${slug}`).join("\n"),
    );
  }
  if (report.duplicates.length) {
    sections.push(
      `Duplicate documentation summaries for ${version}:\n` +
        report.duplicates.map((item) => `- ${item}`).join("\n"),
    );
  }
  return sections.length ? sections.join("\n\n") : undefined;
};

export const assertDocumentationSummaries = (
  release: ReleaseContent,
  snapshots: readonly ReleaseContent[],
  publishedVersions: ReadonlySet<string>,
  authored: AuthoredDocumentationSummaries,
): Map<string, string> => {
  const report = validateDocumentationSummaries(release, snapshots, publishedVersions, authored);
  const message = formatDocumentationSummaryIssues(release.version, report);
  if (message) throw new Error(message);
  return report.resolved;
};
