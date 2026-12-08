import { expect, test } from "vitest";

import { buildSearchRows, buildTreeRows } from "./project-tree";

test("builds visible rows and looks up only expanded directories", () => {
  const visited: string[] = [];
  const rows = buildTreeRows(new Set(["open", "unloaded"]), (path) => {
    visited.push(path);
    if (!path)
      return {
        entries: ["open", "closed", "unloaded"].map((name) => ({ name, kind: "directory" })),
      };
    if (path === "open") return { entries: [{ name: "one.ts", kind: "file" }], truncated: true };
  });
  expect(rows.map(({ path, depth, position, size }) => [path, depth, position, size])).toEqual([
    ["open", 1, 1, 3],
    ["open/one.ts", 2, 1, 2],
    ["\0open", 2, 2, 2],
    ["closed", 1, 2, 3],
    ["unloaded", 1, 3, 3],
  ]);
  expect(visited).toEqual(["", "open", "unloaded"]);
});

test("groups search matches by ancestor and calculates match ranges without losing files", () => {
  const paths = ["src/ui/Needle.ts", "src/ui/OtherNeedle.ts", "src/Needle.ts"];
  const rows = buildSearchRows(paths, "needle", new Set());
  expect(
    rows.filter(({ kind }) => kind === "directory").map(({ path, count }) => [path, count]),
  ).toEqual([
    ["src", 3],
    ["src/ui", 2],
  ]);
  expect(rows.filter(({ kind }) => kind === "file").map(({ matched }) => matched)).toEqual([
    [[0, 6]],
    [[5, 11]],
    [[0, 6]],
  ]);
  expect(buildSearchRows(paths, "needle", new Set(["src/ui"])).map(({ path }) => path)).toEqual([
    "src",
    "src/ui",
    "src/Needle.ts",
  ]);
});

test("highlights the visible filename segment of a path match", () => {
  const rows = buildSearchRows(["src/tools/Build.ts"], "tools/build", new Set());
  expect(rows.at(-1)?.matched).toEqual([[0, 5]]);
});
