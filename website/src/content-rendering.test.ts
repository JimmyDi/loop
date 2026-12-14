import { expect, test } from "vitest";

import { renderContent } from "../scripts/content-plugin";
import { resolveDocumentationSummaries } from "../scripts/documentation-summaries";

const release = {
  schemaVersion: 1 as const,
  version: "1.0.0",
  date: "2026-01-01",
  title: "Loop 1.0.0",
  summary: "Synthetic",
  notes: "Synthetic",
  pages: [
    {
      slug: "web/voice",
      title: "Voice",
      group: "Web",
      source: "packages/web-ui/src/frontend/docs/voice.md",
      markdown: "# Voice",
    },
  ],
};

test("renders safe markdown and resolves links to the latest released docs", () => {
  const value = renderContent(
    "## Setup\n\n## Setup\n\n[Voice](docs/voice.md)\n\n[Unsafe](javascript:alert%281%29)\n\n<script>bad()</script>",
    "packages/web-ui/src/frontend/README.md",
    release,
  );
  expect(value.html).toContain('href="docs/web/voice/"');
  expect(value.html).not.toContain("javascript:");
  expect(value.html).not.toContain("<script>");
  expect(value.headings.map((heading) => heading.id)).toEqual(["setup", "setup-1"]);
});

test("reuses the most recent matching summary from a published snapshot", () => {
  const [voice] = release.pages;
  const older = { ...release, version: "0.9.9" };
  const newer = { ...release, version: "0.10.0" };
  const unpublished = { ...release, version: "0.10.1" };
  const future = { ...release, version: "1.1.0" };
  const changed = { ...release, version: "0.10.2", pages: [{ ...voice, markdown: "Updated" }] };
  const snapshots = [older, newer, changed, future, unpublished];
  const published = new Set([older.version, newer.version, future.version, changed.version]);
  const authored = new Map(
    snapshots.map(({ version }) => [version, new Map([[voice.slug, "Summary from " + version]])]),
  );

  expect(resolveDocumentationSummaries(release, snapshots, published, authored)).toEqual(
    new Map([[voice.slug, "Summary from " + newer.version]]),
  );
});

test("prefers current copy and leaves new, changed, and renamed pages without matching copy", () => {
  const [voice] = release.pages;
  const setup = { ...voice, slug: "setup" };
  const models = { ...voice, slug: "models" };
  const previous = { ...release, version: "0.10.0", pages: [voice, setup, models] };
  const current = {
    ...release,
    pages: [
      { ...voice, title: "Voice settings" },
      { ...setup, markdown: "Updated setup" },
      models,
      { ...voice, slug: "permissions" },
    ],
  };
  const authored = new Map([
    [
      previous.version,
      new Map([
        [voice.slug, "Old voice"],
        [setup.slug, "Old setup"],
        [models.slug, "Old models"],
      ]),
    ],
    [current.version, new Map([[models.slug, "Current models"]])],
  ]);

  expect(
    resolveDocumentationSummaries(current, [previous], new Set([previous.version]), authored),
  ).toEqual(new Map([[models.slug, "Current models"]]));
});
