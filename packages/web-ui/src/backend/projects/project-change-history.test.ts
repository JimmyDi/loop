import { expect, test, vi } from "vitest";

import {
  listProjectCommits,
  listProjectHistory,
  readProjectHistoryDiff,
} from "./project-change-history";
import { projectGit } from "./project-git";

vi.mock("./project-git", async (load) => ({
  ...(await load<typeof import("./project-git")>()),
  projectGit: vi.fn(),
  projectGitPrefix: vi.fn(async () => ({ prefix: "" })),
}));

test("reads commit metadata and previews a project-relative rename", async () => {
  const id = "a".repeat(40);
  const signal = new AbortController().signal;
  vi.mocked(projectGit).mockImplementation(async (_cwd, args) => {
    if (args[0] === "log") return [id, "2026-01-01T00:00:00Z", "Example", ""].join("\0");
    if (args[0] === "rev-parse") return id + "\n";
    if (args.includes("--name-status")) return ["R100", "old.ts", "new.ts", ""].join("\0");
    if (args.includes("--numstat")) return ["0\t0\t", "old.ts", "new.ts", ""].join("\0");
    expect(args.slice(-3)).toEqual(["--", "old.ts", "new.ts"]);
    return "rename from old.ts";
  });
  expect(await listProjectCommits("example", signal)).toEqual([
    { id, date: "2026-01-01T00:00:00Z", title: "Example" },
  ]);
  expect(await listProjectHistory("example", id, signal)).toEqual({
    kind: "ready",
    changes: [
      {
        path: "new.ts",
        previousPath: "old.ts",
        layer: "committed",
        status: "R",
        additions: 0,
        deletions: 0,
      },
    ],
  });
  expect(await readProjectHistoryDiff("example", id, "new.ts", signal)).toEqual({
    kind: "text",
    text: "rename from old.ts",
  });
  expect(await readProjectHistoryDiff("example", id, "../outside.ts", signal)).toEqual({
    kind: "unavailable",
  });
});
