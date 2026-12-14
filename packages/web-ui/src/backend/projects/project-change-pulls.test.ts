import { expect, test, vi } from "vitest";

import { listProjectPulls } from "./project-change-pulls";
import { projectGit } from "./project-git";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("node:child_process", () => ({ execFile: execute }));
vi.mock("./project-git", () => ({ projectGit: vi.fn() }));

test("combines branch and HEAD pull requests without executing commands for another host", async () => {
  const signal = new AbortController().signal;
  vi.mocked(projectGit).mockResolvedValueOnce("https://example.invalid/owner/sample\n");
  expect(await listProjectPulls("example", signal)).toEqual({ kind: "unsupported" });
  expect(execute).not.toHaveBeenCalled();
  vi.mocked(projectGit)
    .mockResolvedValueOnce("https://github.com/example/sample.git\n")
    .mockResolvedValueOnce("b".repeat(40))
    .mockResolvedValueOnce("feature/files\n");
  execute.mockImplementation((_program, args, _options, callback) => {
    expect(args.slice(0, 3)).toEqual(["api", "--hostname", "github.com"]);
    const pull = {
      number: 7,
      title: "Example",
      head: { label: "example:feature/files" },
      base: { label: "example:main" },
    };
    callback(null, { stdout: JSON.stringify([pull]) });
  });
  expect(await listProjectPulls("example", signal)).toEqual({
    kind: "ready",
    pulls: [
      {
        number: 7,
        title: "Example",
        head: "example:feature/files",
        base: "example:main",
        url: "https://github.com/example/sample/pull/7",
      },
    ],
  });
  expect(execute).toHaveBeenCalledTimes(2);
  expect(execute.mock.calls[1][1][3]).toContain("head=example%3Afeature%2Ffiles");
});
