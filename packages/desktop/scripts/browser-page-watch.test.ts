import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

import { readBrowserPageSource } from "../src/browser-page-source";
import { watchBrowserPageScripts } from "./browser-page-watch";

vi.mock("node:fs/promises", async (load) => {
  const fs = await load<typeof import("node:fs/promises")>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

test("the desktop watcher publishes changed TypeScript dependencies as page expressions", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-browser-watch-"));
  const input = join(directory, "source");
  const output = join(directory, "output");
  let close: (() => Promise<void>) | undefined;
  try {
    await mkdir(input);
    const state = join(input, "state.ts");
    await writeFile(state, 'export const value: string = "before";');
    await writeFile(
      join(input, "operation.ts"),
      'import { value } from "./state"; export default (): string => value;',
    );
    await writeFile(join(input, "dom-query.ts"), 'export default (): string => "query";');
    close = await watchBrowserPageScripts(output, input);
    const evaluate = async (operation: string) => {
      const source = await readBrowserPageSource(output, operation);
      return runInNewContext("(" + source + ")()");
    };
    await expect(evaluate("snapshot")).resolves.toBe("before");
    await expect(evaluate("query")).resolves.toBe("query");
    vi.mocked(rename).mockRejectedValueOnce(
      Object.assign(new Error("The existing browser script is open"), { code: "EPERM" }),
    );
    await writeFile(state, 'export const value: string = "after";');
    await vi.waitFor(() => expect(evaluate("snapshot")).resolves.toBe("after"), {
      timeout: 5_000,
    });
  } finally {
    await close?.();
    vi.mocked(rename).mockClear();
    await rm(directory, { recursive: true, force: true });
  }
});
