import { readdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { afterEach, expect, test, vi } from "vitest";

import { searchProjectFiles } from "./project-file-index";
import { listProjectDirectory } from "./project-files";

vi.mock("node:fs/promises", async (load) => ({
  ...(await load<typeof import("node:fs/promises")>()),
  readdir: vi.fn(),
  realpath: vi.fn(),
}));

const entry = (name: string, directory = false) => ({
  name,
  isFile: () => !directory,
  isDirectory: () => directory,
});

const mockTree = (tree: Map<string, readonly ReturnType<typeof entry>[]>) => {
  vi.mocked(realpath).mockImplementation(async (path) => String(path));
  vi.mocked(readdir).mockImplementation(async (path) => {
    const entries = tree.get(String(path));
    if (!entries) throw new Error("Directory unavailable");
    return entries as unknown as Awaited<ReturnType<typeof readdir>>;
  });
};
const signal = new AbortController().signal;

afterEach(() => vi.restoreAllMocks());

test("indexes unopened directories, ranks matches and caps returned paths while counting all matches", async () => {
  const root = resolve("example-ranked");
  const excluded = [
    ".git",
    ".next",
    ".tools",
    "coverage",
    "dist",
    "node_modules",
    "target",
    "vendor",
  ];
  const matches = Array.from({ length: 502 }, (_, index) => entry("needle-" + index + ".ts"));
  mockTree(
    new Map([
      [
        root,
        [
          entry("other-needle.ts"),
          entry("needle-folder", true),
          ...excluded.map((name) => entry(name, true)),
        ],
      ],
      [join(root, "needle-folder"), [entry("a.ts"), ...matches]],
    ]),
  );
  const result = await searchProjectFiles(root, " NEEDLE ", signal);
  expect(result).toMatchObject({ total: 504, truncated: true });
  expect(result.paths).toHaveLength(500);
  expect(result.paths.every((path) => path.startsWith("needle-folder/needle-"))).toBe(true);
  expect((await searchProjectFiles(root, "other", signal)).paths).toEqual(["other-needle.ts"]);
  expect(await searchProjectFiles(root, "needle-folder/a", signal)).toEqual({
    paths: ["needle-folder/a.ts"],
    total: 1,
    truncated: false,
  });
  for (const name of excluded)
    expect(readdir).not.toHaveBeenCalledWith(join(root, name), expect.anything());
});

test("directory pages sort the entire directory before slicing and report their offset", async () => {
  const root = resolve("example-pages");
  const files = Array.from({ length: 2_005 }, (_, index) =>
    entry("f" + String(index).padStart(4, "0")),
  );
  mockTree(new Map([[root, [...files].reverse().concat(entry("z-directory", true))]]));
  const first = await listProjectDirectory(root, "", { signal });
  const next = await listProjectDirectory(root, "", { offset: 2_000, signal });
  expect(first.entries).toHaveLength(2_000);
  expect(first.entries[0]).toEqual({ name: "z-directory", kind: "directory" });
  expect(first).toMatchObject({ offset: 0, truncated: true });
  expect(next).toMatchObject({ offset: 2_000, truncated: false });
  expect(next.entries.map((entry) => entry.name)).toEqual(
    files.slice(1_999).map((entry) => entry.name),
  );
});

test("shares prewarm work, refreshes after TTL, and evicts the least recently used project", async () => {
  const roots = ["example-old", "example-recent", "example-new"].map((path) => resolve(path));
  const [old, recent, newest] = roots;
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
  const tree = new Map(roots.map((path) => [path, [entry("before.ts")]]));
  mockTree(tree);
  vi.mocked(readdir).mockClear();
  await Promise.all([
    searchProjectFiles(old, "", signal),
    searchProjectFiles(old, "before", signal),
  ]);
  expect(readdir).toHaveBeenCalledTimes(1);
  await searchProjectFiles(recent, "", signal);
  await searchProjectFiles(newest, "", signal);
  tree.set(old, [entry("after.ts")]);
  expect((await searchProjectFiles(old, "after", signal)).paths).toEqual(["after.ts"]);
  tree.set(newest, [entry("latest.ts")]);
  expect((await searchProjectFiles(newest, "latest", signal)).paths).toEqual([]);
  now.mockReturnValue(31_001);
  expect((await searchProjectFiles(newest, "latest", signal)).paths).toEqual(["latest.ts"]);
});

test("reuses recent hits and misses without sharing mutable results or rescanning paths", async () => {
  const root = resolve("example-repeat");
  mockTree(new Map([[root, [entry("report.ts"), entry("summary.ts")]]]));
  const result = await searchProjectFiles(root, "report", signal);
  result.paths.length = 0;
  result.total = 0;
  const miss = await searchProjectFiles(root, "absent", signal);
  miss.paths.push("unexpected.ts");

  const lookup = vi.spyOn(String.prototype, "indexOf");
  const repeated = await searchProjectFiles(root, " REPORT ", signal);
  const missing = await searchProjectFiles(root, "absent", signal);
  const scans = lookup.mock.calls.filter(([term]) => term === "report" || term === "absent");
  lookup.mockRestore();
  expect(repeated).toEqual({ paths: ["report.ts"], total: 1, truncated: false });
  expect(missing).toEqual({ paths: [], total: 0, truncated: false });
  expect(scans).toHaveLength(0);
});

test("refining a search re-ranks by filename even when case folding expands the directory", async () => {
  const root = resolve("example-refine");
  mockTree(
    new Map([
      [root, [entry("a-report.txt"), entry("İTEM", true), entry("reports", true)]],
      [join(root, "İTEM"), [entry("report.pdf")]],
      [join(root, "reports"), [entry("notes.md")]],
    ]),
  );
  await searchProjectFiles(root, "port", signal);
  const result = await searchProjectFiles(root, "REPORT", signal);
  expect(result.paths).toEqual(["İTEM/report.pdf", "a-report.txt", "reports/notes.md"]);
  expect((await searchProjectFiles(root, "report.p", signal)).paths).toEqual(["İTEM/report.pdf"]);
  expect((await searchProjectFiles(root, "note", signal)).paths).toEqual(["reports/notes.md"]);
});

test("refining a truncated search still finds matches outside the visible page", async () => {
  const root = resolve("example-truncated");
  const files = Array.from({ length: 501 }, (_, index) => entry("item-" + index));
  mockTree(new Map([[root, [...files, entry("item-z")]]]));
  const broad = await searchProjectFiles(root, "item", signal);
  expect(broad.paths).not.toContain("item-z");
  expect(await searchProjectFiles(root, "item-z", signal)).toEqual({
    paths: ["item-z"],
    total: 1,
    truncated: false,
  });
});

test("keeps indexed entry count bounded and queries a large warm index within the CI budget", async () => {
  for (const size of [50_000, 100_000, 200_001]) {
    const root = resolve("example-benchmark-" + size);
    mockTree(
      new Map([[root, Array.from({ length: size }, (_, index) => entry("file-" + index + ".ts"))]]),
    );
    vi.mocked(readdir).mockClear();
    // Warm both query paths before timing the same mix of hits and misses.
    const hit = await searchProjectFiles(root, "file", signal);
    expect(hit).toMatchObject({ total: Math.min(size, 200_000), truncated: true });
    const miss = await searchProjectFiles(root, "missing", signal);
    expect(miss).toEqual({ paths: [], total: 0, truncated: size > 200_000 });

    const measure = async (query: (sample: number) => string) => {
      const durations = [];
      for (let sample = 0; sample < 24; sample++) {
        const term = query(sample);
        const start = performance.now();
        const result = await searchProjectFiles(root, term, signal);
        durations.push(performance.now() - start);
        expect(result.total > 0).toBe(sample % 2 === 0);
      }
      durations.sort((a, b) => a - b);
      return durations[Math.ceil(durations.length * 0.95) - 1]!;
    };
    const p95 = await measure((sample) => (sample % 2 ? "missing" : "file"));
    const distinctP95 = await measure((sample) => {
      const suffix = String(sample).padStart(2, "0");
      return sample % 2 ? "absent-" + suffix : suffix + ".ts";
    });
    expect(readdir).toHaveBeenCalledTimes(1);
    if (process.env.LOOP_PROJECT_TREE_BENCHMARK)
      process.stdout.write(
        JSON.stringify({ paths: size, p95Ms: p95, distinctP95Ms: distinctP95 }) + "\n",
      );
    expect(p95).toBeLessThan(60);
    expect(distinctP95).toBeLessThan(60);
  }
});
