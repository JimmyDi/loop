import { expect, test } from "vitest";

import { createCodemodeCatalog } from "./catalog";

test("search filters namespaces and describe exposes only one selected schema", async () => {
  const helpers = createCodemodeCatalog(
    [
      {
        name: "read",
        description: "Read a file",
        parameters: { type: "object" },
        execute: () => [],
      },
      {
        name: "external",
        description: "Read external records",
        parameters: { type: "object", required: ["id"] },
        execute: () => [],
      },
    ],
    [{ id: "fixture", name: "Fixture", toolNames: ["external"] }],
  );
  const context = { signal: new AbortController().signal };
  expect(await helpers[0]!.execute(["read", { namespace: "fixture" }], context)).toEqual([
    { name: "external", description: "Read external records", namespace: "fixture" },
  ]);
  expect(await helpers[1]!.execute("external", context)).toMatchObject({
    parameters: { required: ["id"] },
  });
  expect(() => helpers[0]!.execute(["", { limit: 100 }], context)).toThrow("between 1 and 50");
  expect(() => helpers[1]!.execute("unknown", context)).toThrow("Unknown tool");
  expect(() => helpers[1]!.execute("multi_tool_use.parallel", context)).toThrow("Unknown tool");
  expect(await helpers[0]!.execute(["multi_tool_use.parallel"], context)).toEqual([]);
});

test("lists bound description previews but search and inspection use the full definition", async () => {
  const description = "😀".repeat(2000) + " uniqueKeyword";
  const parameters = { type: "object", properties: { query: { type: "string" } } };
  const [search, describe, list] = createCodemodeCatalog(
    [{ name: "lookup", description, parameters, execute: () => [] }],
    [],
  );
  const context = { signal: new AbortController().signal };
  const preview = {
    name: "lookup",
    namespace: "builtin",
    description: "😀".repeat(32) + "…",
    descriptionTruncated: true,
  };
  expect(await search!.execute(["uniqueKeyword"], context)).toEqual([preview]);
  expect(await list!.execute("builtin", context)).toEqual([preview]);
  expect(await describe!.execute("lookup", context)).toEqual({
    name: "lookup",
    namespace: "builtin",
    description,
    parameters,
  });
});

test("search pages through ranked matches within a namespace", async () => {
  const tools = ["other", "readB", "readA", "read"].map((name) => ({
    name,
    description: "read",
    parameters: {},
    execute: () => [],
  }));
  const [search] = createCodemodeCatalog(tools, [
    { id: "fixture", name: "Fixture", toolNames: ["readB", "readA", "read"] },
  ]);
  const page = (offset: unknown) =>
    search!.execute(["read", { offset, limit: 2, namespace: "fixture" }], {
      signal: new AbortController().signal,
    });
  expect(await page(0)).toMatchObject([{ name: "read" }, { name: "readA" }]);
  expect(await page(2)).toMatchObject([{ name: "readB" }]);
  expect(await page(3)).toEqual([]);
  for (const offset of [-1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => page(offset)).toThrow("offset");
  }
});

test("discovery recall at 5 and 10 across 30 developer intents and 100 tools", async () => {
  const intents = [
    ["listIssues", "assignee", "查找 assignee"],
    ["readRange", "spreadsheet_id", "读取 spreadsheetId"],
    ["getCommits", "branchName", "get branch_name"],
    ["listBuilds", "workflowId", "list workflow_id"],
    ["fetchDiff", "baseRef", "比较 base_ref"],
    ["findRuns", "commitSha", "查找 commit_sha"],
    ["getChecks", "pullNumber", "get pull number"],
    ["getTags", "releaseId", "release_id"],
    ["getLogs", "containerName", "get container"],
    ["listPods", "clusterId", "list cluster"],
    ["getFile", "revision", "file revision"],
    ["searchCode", "language", "code language"],
    ["listAlerts", "severity", "list severity"],
    ["lookupSymbol", "qualifiedName", "qualified name"],
    ["getCoverage", "testSuite", "get test_suite"],
    ["listArtifacts", "buildId", "list build_id"],
    ["getPackage", "version", "package version"],
    ["readConfig", "environment", "read environment"],
    ["listReviews", "reviewer", "list reviewer"],
    ["findTickets", "milestone", "查找 milestone"],
    ["listComments", "threadId", "list thread"],
    ["readTable", "schemaName", "read schema"],
    ["findTrace", "spanId", "查找 span_id"],
    ["getMetrics", "percentile", "get percentile"],
    ["getDependencies", "manifest", "get manifest"],
    ["listTasks", "sprint", "list sprint"],
    ["getDeployment", "region", "get region"],
    ["findRoutes", "httpMethod", "HTTP_method"],
    ["getStatus", "serviceId", "get service_id"],
    ["readDocument", "pageTitle", "读取 page_title"],
  ] as const;
  const tools = intents.map(([name, key]) => ({
    name,
    description: "Developer operation",
    parameters: { properties: { [key]: { type: "string" } } },
    execute: () => [],
  }));
  const distractors = Array.from({ length: 70 }, (_, i) => ({
    name: "get_file_" + i,
    description: "list file get read",
    parameters: {},
    execute: () => [],
  }));
  const [search] = createCodemodeCatalog([...distractors, ...tools], []);
  const ranks = await Promise.all(
    intents.map(async ([expected, , query]) => {
      const results = (await search!.execute([query], {
        signal: new AbortController().signal,
      })) as { name: string }[];
      return results.findIndex((row) => row.name === expected);
    }),
  );
  for (const k of [5, 10])
    expect(ranks.filter((rank) => rank >= 0 && rank < k).length / intents.length).toBe(1);
});
