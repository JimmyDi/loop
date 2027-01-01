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

test("the existing Website triggers publish only to Cloudflare", async () => {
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
  expect(Object.keys(workflow.jobs).sort()).toEqual(["build", "cloudflare"]);
  expect(JSON.stringify(workflow.jobs)).not.toMatch(/pages|id-token/i);
  expect(workflow.jobs.cloudflare.needs).toBe("build");
  expect(workflow.jobs.cloudflare.if).toContain("needs.build.result == 'success'");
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
  const publish = deploy.steps.find((step: Step) => step.run?.includes("wrangler deploy"));
  expect(publish.run).toBe(
    "pnpm --filter @loop/website exec wrangler deploy --config wrangler.jsonc",
  );
  for (const field of ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"]) {
    expect(publish.env[field]).toBe("$" + "{{ secrets." + field + " }}");
  }
  expect(JSON.stringify(deploy.steps.filter((step: Step) => step !== publish))).not.toContain(
    "secrets.",
  );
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
    'tar -cf "$RUNNER_TEMP/website.tar" -C website/dist .',
    'sha256sum "$RUNNER_TEMP/website.tar"',
    "actions/upload-artifact@",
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
  ).toBe("website-dist");
  const upload = build.steps.find((s: Step) => s.uses?.startsWith("actions/upload-artifact@"));
  expect(upload.if).toContain("github.event_name != 'pull_request'");
  expect(upload.with).toMatchObject({
    name: "website-dist",
    path: "$" + "{{ runner.temp }}/website.tar",
    "if-no-files-found": "error",
  });
  const runs = deploy.steps.map((step: Step) => step.run ?? step.uses).join("\n");
  expect(runs).not.toContain("build --base");

  expect(runs).toMatch(
    /actions\/download-artifact@[\s\S]*sha256sum --check[\s\S]*tar -xf[\s\S]*wrangler deploy/,
  );
});

test("IndexNow uses the verified sitemap only after Cloudflare succeeds", async () => {
  const { build, cloudflare } = (await website()).jobs;
  expect(JSON.stringify(build)).not.toContain("indexnow.mjs");
  const publish = cloudflare.steps.findIndex((s: Step) => s.run?.includes("wrangler deploy"));
  expect(publish).toBeGreaterThan(-1);
  const notify = cloudflare.steps.filter((s: Step) => s.run?.includes("indexnow.mjs"));
  expect(notify).toHaveLength(1);
  expect(cloudflare.steps.indexOf(notify[0])).toBeGreaterThan(publish);
  expect(notify[0]).toMatchObject({
    if: "vars.INDEXNOW_KEY != ''",
    env: {
      WEBSITE_ORIGIN: "https://codewithloop.com",
      WEBSITE_BASE: "/",
      INDEXNOW_KEY: "$" + "{{ vars.INDEXNOW_KEY }}",
    },
    run: "node website/scripts/indexnow.mjs website/dist/sitemap.xml",
  });
});

test("website analytics uses only optional public build variables", async () => {
  const steps: Step[] = (await website()).jobs.build.steps;
  const build = steps.find((step) => step.run?.includes("build --base"));
  for (const key of ["ANALYTICS_ORIGIN", "ANALYTICS_SITE_KEY"]) {
    expect(build?.env?.["VITE_" + key]).toBe("$" + "{{ vars." + key + " }}");
  }
  expect(JSON.stringify(steps)).not.toMatch(/INGEST_KEY|TURNSTILE_SECRET/);
});
