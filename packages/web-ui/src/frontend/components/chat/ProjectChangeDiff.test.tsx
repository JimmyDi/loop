import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { ProjectChangeDiff } from "./ProjectChangeDiff";

test("renders new-file line numbers and preserves whitespace without rendering diff prefixes", () => {
  const html = renderToStaticMarkup(
    <ProjectChangeDiff path="sample.ts" text={"@@ -0,0 +1,2 @@\n+  first  \n+"} untracked />,
  );
  expect(html).toContain('aria-hidden="true">1</span><code>  first  </code>');
  expect(html).toContain('aria-hidden="true">2</span><code></code>');
  expect(html).not.toContain("@@");
});

test("keeps hunk headers and numbers both sides of a tracked change", () => {
  const html = renderToStaticMarkup(
    <ProjectChangeDiff
      path="sample.ts"
      text={"@@ -7,2 +9,2 @@\n--- old\n+++ new\n same"}
      untracked={false}
    />,
  );
  expect(html).toContain('data-kind="deletion"');
  expect(html).toContain('data-kind="addition"');
  expect(html).toContain('aria-hidden="true">7</span>');
  expect(html).toContain('aria-hidden="true">9</span><code>++ new</code>');
  expect(html).toContain(
    'aria-hidden="true">8</span><span class="project-diff-number" aria-hidden="true">10</span><code>same</code>',
  );
});
