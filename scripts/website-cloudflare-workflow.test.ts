import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { parse } from "yaml";

const read = (path: string) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("Cloudflare serves only the static staging directory with no public routes", async () => {
  const config = JSON.parse(await read("website/wrangler.jsonc"));
  expect(config).toEqual({
    name: "loop-website-staging",
    compatibility_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    workers_dev: false,
    preview_urls: false,
    assets: {
      directory: "./dist",
      html_handling: "auto-trailing-slash",
      not_found_handling: "404-page",
    },
  });
  const site = JSON.parse(await read("website/package.json"));
  expect(site.devDependencies.wrangler).toMatch(/^4[.]\d+[.]\d+$/);
});

type Step = { run?: string; uses?: string; env?: Record<string, string> };

test("only a manual main deployment receives website-staging credentials", async () => {
  const workflow = parse(await read(".github/workflows/website-cloudflare.yml"));
  expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
  expect(workflow.permissions).toEqual({ contents: "read" });
  expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
  const { build, deploy } = workflow.jobs;
  expect(build.if).toContain("github.ref == 'refs/heads/main'");
  expect(build.environment).toBeUndefined();
  expect(JSON.stringify(build)).not.toContain("secrets.");
  expect(deploy.needs).toBe("build");
  expect(deploy.environment).toBe("website-staging");
  expect(deploy.if).toContain("github.ref == 'refs/heads/main'");
  const publish = deploy.steps.at(-1);
  expect(publish.run).toBe(
    "pnpm --filter @loop/website exec wrangler deploy --config wrangler.jsonc",
  );
  for (const field of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]) {
    expect(publish.env[field]).toBe("$" + "{{ secrets." + field + " }}");
  }
  expect(JSON.stringify(deploy.steps.slice(0, -1))).not.toContain("secrets.");
});

test("only scanned, size-checked assets from npm-confirmed releases reach Wrangler", async () => {
  const { build, deploy } = parse(await read(".github/workflows/website-cloudflare.yml")).jobs;
  const steps = build.steps.map((step: Step) => step.run ?? step.uses).join("\n");
  let last = -1;
  for (const command of [
    "node scripts/published-release-versions.mjs",
    "pnpm --filter @loop/website build --base=/",
    "node website/scripts/check-cloudflare-assets.ts",
    "pnpm check:sensitive --artifacts website/dist",
    "wrangler deploy --dry-run",
    "actions/upload-artifact@",
  ]) {
    expect(steps.indexOf(command), command).toBeGreaterThan(last);
    last = steps.indexOf(command);
  }
  expect(
    build.steps.find((step: Step) => step.run?.includes("build --base"))?.env.WEBSITE_ORIGIN,
  ).toBe("https://codewithloop.com");
  const runs = deploy.steps.map((step: Step) => step.run ?? step.uses).join("\n");
  expect(runs).toMatch(/actions\/download-artifact@[\s\S]*sha256sum --check[\s\S]*wrangler deploy/);
});
