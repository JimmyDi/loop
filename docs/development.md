# Development and distribution

## Setup

Loop requires Node.js 24+ and pnpm 11. Install workspace dependencies from the repository root:

```bash
pnpm install
pnpm dev
```

The browser opens when the local service is ready. Configure a provider in Settings → Models before creating a conversation. Development uses Vite middleware for frontend HMR on the same loopback port as the API. A separate `tsx watch` process restarts the Node backend when its loaded source files change; frontend source is excluded from backend watching. The backend runs without Node's `--watch`, keeping its Worker channels free of Node dependency-tracking messages.

For the terminal, configure the environment described in [models](../packages/coding-agent/src/docs/models.md), then run pnpm coding-agent. The application entry loads the working directory's .env; inherited environment variables take precedence. SDK imports do not load environment files.

Vite initialization errors leave the API and sessions running. Development falls back to the last Web build, or shows a retrying unavailable page if no build exists; page requests retry initialization after the configuration is fixed. Frontend source and package-level TypeScript build configuration are excluded from backend restarts. See [server recovery](../packages/web-ui/src/backend/docs/server.md#readiness-and-development-updates) for the retry and restart limits. Restart `pnpm dev` after updating its watcher command.

## Build and launch

```bash
pnpm build
node dist/bin.js web
node dist/bin.js web --port 3081 --no-open
node dist/bin.js --help
```

Production serves prebuilt Web assets from the installed package, independently of the working directory. Vite and Bun are not runtime requirements. The server binds to loopback only; browser opening is suppressed over SSH and with --no-open.

## Packages

Three private packages own Agent, coding-agent and Web. The public root distribution is named `@loop-harness/loop`. Installed SDK consumers import `@loop-harness/loop`; workspace consumers import @loop/agent or @loop/coding-agent. Public exports resolve to build output; development uses the loop-source export condition.

Web and terminal/SDK entries consume coding-agent; coding-agent consumes agent; agent calls the model API through its injected stream function. The model-runtime module configures the model runtime and injects its stream function; the agent loop initiates requests. Browser/shared modules may consume coding-agent types but cannot import its runtime. SDK imports do not load terminal or Web implementations.

## Validation

Run pnpm typecheck, pnpm check and pnpm build. Run affected tests with pnpm exec vitest run followed by their file paths. Build before tests that launch the compiled application. Model tests use synthetic local responses. Confined shell tests require macOS Seatbelt or Linux Bubblewrap.

Pull requests run the required `verify (macos-latest)` check on Intel (`macos-15-intel`) to reduce queue times. Merge queue and release checks use Apple Silicon (`macos-latest`).

Linux CI installs Bubblewrap and, when Ubuntu restricts unprivileged user namespaces, loads an AppArmor profile permitting them specifically for /usr/bin/bwrap on the disposable runner. A sandbox startup probe must pass before running the suite. Network isolation and capability dropping remain enabled; sandbox failures are not skipped or retried without confinement. PTY tests accept Linux EIO as terminal EOF while still requiring the CLI to exit successfully.

Windows CI runs type, formatting and architecture checks, builds and packs the distribution, and verifies an isolated installation's CLI, SDK and Web assets/API. Its test selection covers Agent, Web frontend/shared behavior, static-asset confinement, CLI argument parsing, SDK setup, file tools, release validation, distribution contents and rejection of unavailable sandboxes. The complete application suite, POSIX PTY and real confined-shell integration tests run on Linux and macOS. Windows has no confined-shell backend; restricted Bash commands fail closed. This CI coverage does not claim full Windows terminal or shell support.

Package verification exercises graceful Web shutdown via SIGTERM on Unix and a verifier-only IPC hook invoking the same handler on Windows, where Node's kill() forcibly terminates children. Source checkout uses LF line endings across runners. A failure on one operating system does not cancel the other matrix jobs.

The active main-branch ruleset requires a pull request and the GitHub Actions checks `verify (ubuntu-latest)`, `verify (macos-latest)` and `verify (windows-latest)` before merging. The PR must be up to date with main; failed, pending or missing required checks block merging. No bypass actors are configured. These requirements live in GitHub repository settings, not workflow YAML; preserve or update the required names when renaming jobs.

### Biome rules

`pnpm check` runs Biome with the explicit rules in [biome.json](../biome.json). Correctness checks reject assignments to constants and unreachable code. Suspicious checks reject duplicate switch cases, duplicate object keys and comparisons of a value with itself. Use `Number.isNaN(value)` to test for NaN.

To measure a candidate rule across the configured files before enabling it, run it in isolation. For example, to check for unreachable code, run the following command from the repository root.

```bash
pnpm exec biome lint --only=correctness/noUnreachable --max-diagnostics=none .
```

## Dependency security repairs

The shared lockfile records compatible security updates for indirect dependencies. Both Vitest declarations require at least 4.1.12 to include the patched mocker. [Workspace overrides](../pnpm-workspace.yaml) restrict Undici 8.x below 8.12.2 and Zod 4.x below 4.6.6 to patched versions without replacing other major versions. They cover peer and optional resolutions that retained vulnerable versions during ordinary updates.

Mermaid's KaTeX dependency is overridden to 0.18.11, the application's existing patched version, because its declared 0.16.x range cannot select the fix. This crosses Mermaid's declared range; the Mermaid rendering regression includes a math label, and Markdown math rendering is checked separately. Remove the Mermaid override when its upstream dependency range selects a patched KaTeX. Remove the Undici and Zod overrides when removing each entry and regenerating the lockfile no longer resolves vulnerable versions.

Renovate remains responsible for dependency updates, including explicit workspace overrides, and weekly lockfile maintenance. These constraints repair the identified vulnerabilities; they do not enable automatic discovery and repair of every future indirect vulnerability. Review dependency constraints and affected consumers before adding or changing overrides.

Run the vulnerability check from the repository root after updating dependencies:

```bash
pnpm audit
```

Use `pnpm audit --fix=update` to attempt compatible lockfile repairs first, inspect the resulting changes, then run affected tests and builds. A successful audit reports only vulnerabilities known to the registry at that time. CI checks and manual review are still required before merging dependency changes.

## Distribution

The root tarball contains minified CLI/SDK JavaScript, minified Web assets, public SDK type declarations and license notices. Production builds disable JavaScript, CSS and declaration source maps, remove ordinary code comments and strip generated source-location comments from declarations. SDK types remain readable because they describe the public API, not its implementation. Development retains source access and HMR.

Every root build runs pnpm check:distribution. It rejects source files, tests, unexpected assets, separate or inline source maps and generated source-location comments, including files accidentally copied into dist. Packing runs this build through prepack. Do not bypass lifecycle scripts for releases; the command below skips them only after a verified build.

These measures exclude original TypeScript/TSX and reconstruction metadata, but do not make distributed code confidential or prevent reverse engineering. Anyone running the package can inspect or reformat its JavaScript and observe its behavior; minification also reduces stack-trace readability. Native binaries and obfuscation cannot guarantee otherwise. Code that must remain confidential must run on a controlled remote service and must not be distributed to clients. Loop currently runs locally.

Verify a local package after building:

```bash
pnpm --config.ignore-scripts=true pack
pnpm verify:package loop-harness-loop-0.1.2.tgz
```

Verification checks the actual tarball's file list and installed Loop payload, installs production dependencies, rejects module resolution outside the installation, and checks SDK imports, CLI help, Web assets/API and shutdown. Third-party production dependencies keep their own published contents and license notices; Loop's content checks cover its own distribution.

Publish the verified tarball from an npm account with publishing rights in the `loop-harness` organization. The root manifest sets public access and the npm registry; packaging and local verification do not publish a release. Complete npm authentication and any required two-factor verification locally.

```bash
npm whoami --registry=https://registry.npmjs.org/
npm publish ./loop-harness-loop-0.1.2.tgz --access public --registry=https://registry.npmjs.org/
npx @loop-harness/loop@0.1.2 web
```

The executable remains `loop`; internal `@loop/*` packages stay private and are bundled into this single public package. The [Check workflow](../.github/workflows/check.yml) builds, packs and verifies on Linux, macOS and Windows, with the platform-specific test coverage described above. Creating or reopening a pull request, or pushing new commits to its branch, runs one matrix. There is no separate branch-push trigger: merging into or directly pushing to `main` does not start another check, and branches without a PR are not checked automatically. Release tags invoke the same checks through the Release workflow. It uses a version-independent `loop.tgz` filename so version bumps do not require editing CI. PR checks do not publish.

## Automated releases

The [Release workflow](../.github/workflows/release.yml) runs on pushes of tags matching `v[0-9]*`, excluding voice resource tags such as `voice-v1.0.1`. It accepts only stable `vX.Y.Z` tags matching the root package version, on commits already merged into `main`. Prerelease tags are rejected and cannot update npm's `latest` channel.

Before the first automated release, configure a Trusted Publisher in the npm package settings. Select GitHub Actions, enter this repository's owner and name, and set the workflow filename to `release.yml` (without a directory). Allow direct publishing with `npm publish` if npm displays an allowed-actions setting. Leave the environment field empty; this workflow does not use a GitHub deployment environment. The package's `repository.url` must match the GitHub repository exactly, including case. See [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/).

Publishing uses Node.js 24, npm 11.5.1 or newer and short-lived OIDC credentials. Only the publish job receives `id-token: write`; no npm token secret is needed. This repository is public, and the published package includes npm provenance. Configuring the workflow file does not configure npm's trust relationship.

For each release:

1. Update the root package version. Internal workspace packages remain private.
2. Move pending changelog entries into a new `## [X.Y.Z] - YYYY-MM-DD` release section immediately below Unreleased, with release notes and a valid date no later than the current UTC date. Keep exactly one empty `## [Unreleased]` section at the top, followed by releases in reverse chronological order. Release validation rejects missing, duplicate or misplaced Unreleased sections and pending entries.
3. Merge those changes, then create and push the matching tag on that commit. For example, after preparing version `0.1.2`:

```bash
git tag -a v0.1.2 -m "Release v0.1.2"
git push origin v0.1.2
```

The workflow rejects existing npm versions and stops if registry availability cannot be confirmed. It runs the shared Check workflow on all three operating systems, then publishes the exact tarball verified on Linux after all matrix jobs pass. The publish job downloads that run's artifact and does not rebuild or execute package lifecycle scripts. Release runs are serialized. After npm publication succeeds, it creates `Loop vX.Y.Z — CLI, SDK & Web` as the latest GitHub Release, with that version's changelog notes, the verified npm tarball and SHA256SUMS. Voice resource releases never replace the latest application release.

Package publication uses npm only; GitHub Packages is not part of this workflow. Already published package versions and public voice assets are never overwritten by these workflows. If GitHub Release creation fails after npm publication succeeds, rerun only failed jobs to avoid publishing the same npm version again.

If validation, tests or authentication fail, publishing stops. Configure npm trust before retrying an authentication failure. Before retrying an uncertain publish, check npm for that version: published versions cannot be overwritten. Do not move an existing release tag; prepare a new version for changed code. The already published `0.1.0` is not a test release for this workflow.

## Knowledge resource releases

The [Knowledge workflow](../.github/workflows/knowledge-native.yml) publishes the embedding and reranking models, tokenizers, CPU engines, licenses and checksums to a separate GitHub Release. It leaves npm and the latest application release unchanged.

- **Pushing to `main`** triggers publication when the native engine, packaging code, model files, integrity checks or bundled licenses change. Bump `version` in the [catalog](../packages/coding-agent/src/core/knowledge/catalog.ts) in the same change. The workflow creates the matching tag on the pushed commit. Changes limited to the workflow, its change detector or model display names only run validation builds. Tests and ordinary documentation do not trigger builds.
- **Pushing a `knowledge-vX.Y.Z` tag** requests publication of a prepared version. The tag must match the catalog version on that commit.
- **Manual runs** only build artifacts. The optional `release_tag` must match the catalog. Leave `targets` blank to build all five platforms or pass a comma-separated subset of `darwin-arm64`, `darwin-x64`, `linux-arm64`, `linux-x64` and `win32-x64`.

Automatic runs build all five platforms. Publication waits for model verification and every engine build. The workflow uploads to a draft and publishes it after uploading `SHA256SUMS`. Rerun a failed upload on the same commit to resume its draft. Choose a new version if the release is public or if its tag or draft points to a different commit.
