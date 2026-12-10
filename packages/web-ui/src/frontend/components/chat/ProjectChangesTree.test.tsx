import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import "../../i18n/setup";
import { ProjectChangesTree } from "./ProjectChangesTree";

test("sorts folders before files and shows a single renamed leaf with both layers", () => {
  const html = renderToStaticMarkup(
    <ProjectChangesTree
      filtering={false}
      select={() => {}}
      selected="src/new.ts"
      counts={({ additions, deletions }) => (
        <span>
          {additions}/{deletions}
        </span>
      )}
      changes={[
        { path: "root.txt", layer: "unstaged", status: "M", additions: 1, deletions: 1 },
        {
          path: "src/new.ts",
          previousPath: "src/old.ts",
          layer: "staged",
          status: "R",
          additions: 1,
          deletions: 0,
        },
        { path: "src/new.ts", layer: "unstaged", status: "M", additions: 3, deletions: 2 },
      ]}
    />,
  );
  expect(html.indexOf('title="src"')).toBeLessThan(html.indexOf(">root.txt</span>"));
  expect(html.match(/>new\.ts<\/span>/g)).toHaveLength(1);
  expect(html).toContain("src/old.ts → src/new.ts");
  expect(html).toContain("Staged · Renamed, Unstaged · Modified");
  expect(html).toContain('data-dot="true" aria-label="Unstaged · Modified"');
  expect(html).toContain('data-dot="true" aria-label="Staged · Renamed, Unstaged · Modified"');
  expect(html).toContain('class="project-change-dot" aria-hidden="true"');
  expect(html).toContain(">4/2</span>");
  expect(html).toContain('aria-current="true"');
});
