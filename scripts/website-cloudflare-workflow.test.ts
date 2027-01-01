import { readFile, readdir } from "node:fs/promises";
import { expect, test } from "vitest";
import { parse } from "yaml";

const read = (path: string) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("the single website Worker leaves domain cutover to the operator", async () => {
  const config = JSON.parse(await read("website/wrangler.jsonc"));
  expect(config).toEqual({
    name: "loop-website",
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

const website = async () => parse(await read(".github/workflows/website.yml"));

test("Pages and Cloudflare share the existing Website triggers and build", async () => {
  const workflow = await website();
  const paths = [
    "website/**",
    "docs/assets/readme/social-preview.png",
    "releases/**",
    "scripts/release-content/**",
    "scripts/published-release-versions.mjs",
    "scripts/check-sensitive.ts",
    "scripts/sensitive-data/**",
    ".gitleaks.toml",
    ".github/workflows/website.yml",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
  ];
  expect(workflow.on).toEqual({
    pull_request: { paths },
    push: { branches: ["main"], paths },
    workflow_dispatch: null,
    workflow_run: { workflows: ["Release"], types: ["completed"] },
  });
  expect(workflow.jobs.build.if).toContain("github.event.workflow_run.conclusion == 'success'");
  expect(workflow.jobs.deploy.needs).toBe("build");
  expect(workflow.jobs.cloudflare.needs).toBe("build");
  expect(workflow.jobs.cloudflare.if).toContain(workflow.jobs.deploy.if);
  expect(await readdir(new URL("../.github/workflows/", import.meta.url))).not.toContain(
    "website-cloudflare.yml",
  );
});

test("only the main Cloudflare deployment receives website credentials", async () => {
  const workflow = await website();
  expect(workflow.permissions).toEqual({ contents: "read" });
  expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
  const { build, cloudflare: deploy } = workflow.jobs;
  expect(build.environment).toBeUndefined();
  expect(JSON.stringify(build)).not.toContain("secrets.");
  expect(deploy.needs).toBe("build");
  expect(deploy.environment).toBe("website");
  expect(deploy.if).toContain("github.event_name != 'pull_request'");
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
  const { build, cloudflare: deploy } = (await website()).jobs;
  const steps = build.steps.map((step: Step) => step.run ?? step.uses).join("\n");
  let last = -1;
  for (const command of [
    "node scripts/published-release-versions.mjs",
    "pnpm --filter @loop/website build --base=/",
    "node website/scripts/check-cloudflare-assets.ts",
    "pnpm check:sensitive --artifacts website/dist",
    "wrangler deploy --dry-run",
    "actions/upload-pages-artifact@",
    'sha256sum "$RUNNER_TEMP/artifact.tar"',
  ]) {
    expect(steps.indexOf(command), command).toBeGreaterThan(last);
    last = steps.indexOf(command);
  }
  expect(
    build.steps.find((step: Step) => step.run?.includes("build --base"))?.env.WEBSITE_ORIGIN,
  ).toBe("https://codewithloop.com");
  expect(build.outputs.digest).toBe("$" + "{{ steps.bundle.outputs.digest }}");
  expect(deploy.steps.find((s: Step) => s.uses?.startsWith("actions/checkout@"))?.with.ref).toBe(
    "$" + "{{ needs.build.outputs.commit }}",
  );
  expect(
    deploy.steps.find((s: Step) => s.uses?.startsWith("actions/download-artifact@"))?.with.name,
  ).toBe("github-pages");
  const runs = deploy.steps.map((step: Step) => step.run ?? step.uses).join("\n");
  expect(runs).not.toContain("build --base");
  expect(runs).not.toContain("indexnow.mjs");
  expect(runs).toMatch(/actions\/download-artifact@[\s\S]*sha256sum --check[\s\S]*wrangler deploy/);
});
