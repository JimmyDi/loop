import { expect, test } from "vitest";

import { highlightProjectFile } from "./project-file-highlight";

test("highlights large Markdown, YAML and JSON previews and leaves unknown formats plain", () => {
  const padding = "a".repeat(66000);
  expect(highlightProjectFile("../other/README.md", "# Heading\n\n" + padding)).toContain(
    "hljs-section",
  );
  expect(highlightProjectFile("lock.yaml", "name: " + padding)).toContain("hljs-attr");
  expect(highlightProjectFile("file.json", JSON.stringify({ value: padding }))).toContain(
    "hljs-attr",
  );
  expect(highlightProjectFile("file.unknownext", "plain")).toBeUndefined();
  expect(highlightProjectFile("file.md", "a".repeat(512 * 1024 + 1))).toBeUndefined();
});

test("hosts highlights comments, addresses and names while escaping markup", () => {
  const html = highlightProjectFile(
    "etc/hosts",
    "# <example>\n192.0.2.1 example.test\n::1 localhost",
  );
  expect(html).toContain("hljs-comment");
  expect(html).toContain("&lt;example&gt;");
  expect(html?.match(/hljs-number/g)).toHaveLength(2);
  expect(html).toContain('class="hljs-title">example.test');
});
