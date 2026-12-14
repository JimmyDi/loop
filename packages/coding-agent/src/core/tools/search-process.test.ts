import { resolve } from "node:path";
import { expect, test } from "vitest";

import { runSearch } from "./search-process";

test("terminates past the deadline and preserves already read matches", async () => {
  const filename = resolve("search-fixture.txt");
  const record = filename + "\0" + "2:sample\n";
  const code = "process.stdout.write(" + JSON.stringify(record) + "); setInterval(() => {}, 1000);";
  const signal = new AbortController().signal;
  await expect(
    runSearch(process.execPath, ["-e", code], process.cwd(), 100, signal),
  ).resolves.toEqual({
    status: "timed_out",
    matches: [{ path: "search-fixture.txt", line: 2, text: "sample" }],
  });
}, 10000);
