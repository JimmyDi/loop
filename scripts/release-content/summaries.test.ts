import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "vitest";

import { readReleaseCatalog } from "./catalog.ts";
import {
  assertDocumentationSummaries,
  formatDocumentationSummaryIssues,
  parseAuthoredSummaries,
  readAuthoredSummaries,
  validateDocumentationSummaries,
} from "./summaries.ts";
import type { ReleaseContent } from "./types.ts";

const makeRelease = (
  version: string,
  pages: { slug: string; title: string; markdown: string }[],
): ReleaseContent => ({
  schemaVersion: 1,
  version,
  date: "2026-12-23",
  title: `Loop ${version}`,
  summary: "Synthetic release summary.",
  notes: "- Synthetic change.",
  pages: pages.map((page) => ({
    ...page,
    group: "Start here",
    source: `${page.slug}.md`,
  })),
});

test("reuses unchanged earlier published summaries and flags modified or missing pages", () => {
  const prev = makeRelease("0.13.0", [
    { slug: "getting-started", title: "Loop", markdown: "# Loop\n\nUnchanged." },
    { slug: "coding-agent/cli", title: "CLI", markdown: "# CLI\n\nOld body." },
  ]);
  const next = makeRelease("0.14.0", [
    { slug: "getting-started", title: "Loop", markdown: "# Loop\n\nUnchanged." },
    { slug: "coding-agent/cli", title: "CLI", markdown: "# CLI\n\nUpdated body." },
    { slug: "coding-agent/new-feature", title: "New", markdown: "# New\n\nAdded page." },
  ]);
  const authored = parseAuthoredSummaries({
    "0.13.0": {
      "getting-started":
        "Install Loop Desktop or start Loop Web, CLI, and TypeScript SDK for local-first AI coding.",
      "coding-agent/cli":
        "Run Loop from the terminal in interactive mode or one-shot print mode with flags.",
    },
  });

  const report = validateDocumentationSummaries(next, [next, prev], new Set(["0.13.0"]), authored);
  expect(report.resolved.get("getting-started")).toContain("Install Loop Desktop");
  expect(report.missing).toEqual(["coding-agent/cli", "coding-agent/new-feature"]);
  expect(report.invalid).toEqual([]);
  expect(report.duplicates).toEqual([]);
  expect(formatDocumentationSummaryIssues("0.14.0", report)).toContain(
    "Missing documentation summaries for 0.14.0",
  );
});

test("rejects invalid and duplicate summaries", () => {
  const release = makeRelease("0.14.0", [
    { slug: "getting-started", title: "Loop", markdown: "# Loop" },
    { slug: "web", title: "Web", markdown: "# Web" },
    { slug: "cli", title: "CLI", markdown: "# CLI" },
  ]);
  const authored = parseAuthoredSummaries({
    "0.14.0": {
      "getting-started": "too short",
      web: "Explore Loop Web features for local coding chats, permissions, and model settings.",
      cli: "Explore Loop Web features for local coding chats, permissions, and model settings.",
    },
  });

  expect(() => assertDocumentationSummaries(release, [release], new Set(), authored)).toThrow(
    /Invalid documentation summaries[\s\S]*Duplicate documentation summaries/,
  );
});

test("every committed release snapshot newer than or equal to the latest published version has valid summaries", async () => {
  const root = resolve(import.meta.dirname, "../..");
  const snapshots = await readReleaseCatalog(root);
  const published = new Set(
    JSON.parse(await readFile(resolve(root, "releases/published.json"), "utf8")) as string[],
  );
  const authored = await readAuthoredSummaries(root);
  expect(authored).toBeDefined();

  const latestPublished = snapshots.find((snapshot) => published.has(snapshot.version));
  expect(latestPublished).toBeDefined();
  const candidates = snapshots.filter(
    (snapshot) => snapshot.version === latestPublished!.version || !published.has(snapshot.version),
  );
  for (const snapshot of candidates) {
    assertDocumentationSummaries(snapshot, snapshots, published, authored!);
  }
});
