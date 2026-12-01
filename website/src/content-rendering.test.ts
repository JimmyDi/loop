import { expect, test } from "vitest";

import { documentationSummary, renderContent } from "../scripts/content-plugin";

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

test("extracts plain text from the first Markdown paragraph", () => {
  const markdown = [
    "# Voice",
    "",
    "Use **local [voice](setup.md)**.  ",
    "Run the local recognition setup first.",
    "",
    "Later.",
  ].join("\n");
  expect(documentationSummary(markdown, "Voice")).toBe(
    "Use local voice. Run the local recognition setup first.",
  );
  expect(documentationSummary("# Voice", "Voice")).toBe("Voice");
  const summary = documentationSummary("Local voice. ".repeat(20), "Voice");
  expect(summary.length).toBeLessThanOrEqual(150);
  expect(summary).toMatch(/(?:Local|voice\.)…$/);
});

test("skips image-only and short paragraphs when choosing a documentation summary", () => {
  const image = "![A long descriptive label for the opening diagram](diagram.png)";
  const intro = "This paragraph describes how to configure voice controls.";
  expect(documentationSummary([image, "Get started.", intro].join("\n\n"), "Voice")).toBe(intro);
  expect(documentationSummary(image + "\n\nGet started.", "Voice")).toBe("Voice");
});
