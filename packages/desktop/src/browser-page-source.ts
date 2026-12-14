import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const readBrowserPageSource = (directory: string, operation: string) =>
  readFile(
    join(directory, operation === "query" ? "browser_dom_query.js" : "browser_use.js"),
    "utf8",
  );
