# Contributing

## Quick start for a targeted Web UI test

Install Node.js 24 or newer and pnpm 11.25.0, the version pinned in
[package.json](package.json). From the repository root, check both versions,
install workspace dependencies and run the model retry test once.

```bash
node --version
pnpm --version
pnpm run sync
pnpm exec vitest run packages/web-ui/src/frontend/components/chat/ModelRetryStatus.test.tsx
```

`pnpm run sync` runs `pnpm install --frozen-lockfile`. It installs dependencies
from the committed lockfile. Run it again after pulling dependency changes.

Expect one passing test in [ModelRetryStatus.test.tsx](packages/web-ui/src/frontend/components/chat/ModelRetryStatus.test.tsx).
It checks both `Reconnecting 3/5` in English and `正在重连 5/5` in Chinese.
The test renders the component locally and needs no build or provider credentials.

## Validation

Use Vitest, TypeScript and Biome. Run `pnpm build` before integration tests that launch the distribution. Keep examples synthetic and provider credentials in environment variables.

Run only tests covering the changed behavior and directly affected consumers by default, using `pnpm exec vitest run <affected test files>`. Do not automatically run the full suite when finishing work or preparing a PR. Broaden coverage only for an explicit request or a concrete risk that targeted tests cannot verify, and explain why. Keep applicable formatting, type, architecture and build checks; Markdown-only edits normally require content/link checks instead of application tests. See [agent validation rules](AGENTS.md#validation).

## Sensitive data before a PR

Before an authorized PR creation and before pushing its content, check the complete outgoing change set, outgoing history when inspection is authorized, PR text, and attachments locally. Check credentials, personal information, private paths and infrastructure, real conversation/task data, logs, caches, local configuration, and hidden data in generated files, metadata, archives or screenshots. Use synthetic values and repository-relative paths. If sensitive information is found, stop PR creation or updates and related pushes/uploads; do not automatically modify, redact, delete, or exclude affected content. Report only the category, a safe repository-relative location, and the blocked status, without exposing original values; redact sensitive portions of filenames or paths in the report. Wait for explicit user instructions before remediation, then recheck authorized corrections before publication. Uninspected outgoing material also blocks publication. Recheck newly changed content before PR updates, without rescanning unchanged material. The detailed scope and handling rules are in [the pre-PR sensitive-data check](AGENTS.md#pre-pr-sensitive-data-check).

### Automated check

Use your public handle and GitHub noreply email for both Author and Committer. GitHub-provided noreply bot identities are accepted. Use repository-local Git settings when you need different identities for different projects.

Run the scan with Node.js 24 and Gitleaks v8 installed locally. Substitute the full commit IDs for the target branch and outgoing HEAD.

```bash
pnpm check:sensitive --range BASE_SHA HEAD_SHA
```

To use the pinned, network-isolated Gitleaks container, set LOOP_SENSITIVE_GITLEAKS_DOCKER=1. Enable the versioned hook if the clone does not already manage hooks. Otherwise, have the existing hook forward the Git pre-push input to the scanner. Linked worktrees normally share this setting.

```bash
git config --local core.hooksPath .githooks
```

The hook checks outgoing updates before transfer. For new refs, it uses local remote-tracking branches to exclude known remote history. Keep those refs current and scan explicitly against the intended target before opening a PR. The PR check uses the full outgoing commit range, even if a later commit removes a match. A credential match confined to deleted lines is reported without blocking a cleanup. Review the existing target history and credential remediation separately.

CI checks common credential patterns, tracked paths, new occurrences of email addresses and local home paths, Author and Committer emails, and metadata containers in changed PNG, JPEG and WebP files under docs/assets and website/public. Image findings require local review, including when metadata could contain legitimate attribution. Use reserved example domains in fixtures. Review names, addresses, binary contents, PR attachments and other contextual data separately. Diagnostics report categories and commit IDs without matched values.

For npm and public website uploads, CI also checks generated files for credential patterns and local paths. Email checks run on changed source content and artifact file names. Generated file bodies include bundled dependencies and previously published material. To run the same check locally use pnpm check:sensitive --artifacts DIRECTORY with an already-built directory inside the repository. Workspace GitHub settings remain separate. Enable Secret scanning and Push protection and require the Sensitive data status check on main.

## Changelog

During release preparation, generate and review the matching documentation snapshot with
`pnpm release:content "Release highlights"` after finalizing source docs and dated notes.
See [release content lifecycle](docs/releases.md).

Agents must execute this step automatically during explicitly requested release preparation
or an authorized application release, following [release preparation instructions](AGENTS.md#release-preparation).
Review the snapshot before building or packaging; regenerate after source edits.

The root [CHANGELOG.md](CHANGELOG.md) tracks changes across Agent, coding-agent, and Web UI. Keep exactly one `Unreleased` section at the top, followed by releases in reverse chronological order. Update that section alongside features, fixes, and compatibility changes in the same PR. Agent instructions in [AGENTS.md](AGENTS.md#changelog-maintenance) make this part of completing the task, without a separate reminder.

Use the applicable categories in order: Breaking Changes, Added, Changed, Fixed, Removed. Write concise English entries describing the effect on users or API consumers, identifying the affected surface. Include migration guidance for breaking changes. Refine the existing entry as a PR evolves; do not add one entry per edit or commit. Preserve unrelated entries, omit empty categories, and use only verified public issue/PR links.

Pure formatting, tests, internal refactoring without behavior changes, and routine documentation updates can omit an entry. Briefly explain why in the PR. Changelog entries supplement the feature documentation; update both when behavior changes.

During an explicitly requested release preparation, move the accumulated entries into a new release section immediately below Unreleased under the confirmed version and release date (`## [X.Y.Z] - YYYY-MM-DD`), leaving a fresh, empty `## [Unreleased]` at the top. Keep previously released sections unchanged. Recording changes does not itself create a release or authorize publishing.

This is an agent instruction workflow, not a background service. Agents need to load the repository instructions. Loop reads context files when creating a session; after changing these rules, create a new Loop session to load them. See [project context files](packages/coding-agent/src/docs/context-files.md).

## Pull request titles

Use Conventional Commits: `<type>[optional scope][!]: <summary>`. The summary must be non-empty and describe the final change. Use lowercase types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, or `revert`. Scope is optional; `!` indicates a breaking change.

Examples:

- `feat(coding-agent): add session recovery`
- `refactor!: simplify Loop to CLI and SDK`
- `chore: update development dependencies`
