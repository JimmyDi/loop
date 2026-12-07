import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

import { readBrowserPageSource } from "./browser-page-source";

test("reads the correct compiled script and observes bundle replacement", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loop-browser-source-"));
  try {
    const operation = join(directory, "browser_use.js");
    await writeFile(join(directory, "browser_dom_query.js"), "() => 'query'");
    await expect(readBrowserPageSource(directory, "query")).resolves.toBe("() => 'query'");
    await expect(readBrowserPageSource(directory, "snapshot")).rejects.toMatchObject({
      code: "ENOENT",
    });
    await writeFile(operation, "() => 'before'");
    await expect(readBrowserPageSource(directory, "snapshot")).resolves.toBe("() => 'before'");
    await writeFile(operation, "() => 'after'");
    await expect(readBrowserPageSource(directory, "snapshot")).resolves.toBe("() => 'after'");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
