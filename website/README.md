# Loop website

An independently maintained React website with CSS Modules and build-time static HTML. The
homepage uses reviewed bilingual marketing copy. Docs follows only the latest npm release
without a version selector; Docs and full release-note navigation keep the page mounted while loading and
supports browser Back/Forward. Changelog retains release history. They consume
release snapshots through build tooling without importing application packages or calling
model/application APIs. See [release content lifecycle](../docs/releases.md).

Docs uses the English search and social descriptions in [summaries.json](content/docs/summaries.json).
Key new or revised descriptions by release version and page slug after reviewing the release
snapshot. The build prefers a description for the current version and can reuse the most recent
one from an earlier published snapshot with the same slug, title, and Markdown. The production
build lists pages that still need review. Their description metadata stays empty until a matching
description is available.
Pages declare English as the document language, while localized interface text follows the selected
site language. The canonical URL for the Docs landing page is the Getting Started URL.

Full-text documentation search uses a separate JavaScript chunk. Only documentation pages
schedule it in the background after the window load event and an idle callback (a one-second
delay on browsers without idle callbacks). Focusing or typing in search loads it immediately.
The document and navigation remain visible during loading or failure; search shows its status
and offers a retry after failure. The homepage does not request the search index. Product
screenshots below the hero retain native lazy loading and demos request upcoming frames only
while visible and playing.

The production homepage embeds its compiled styles in the static HTML so the header, title and
startup command can paint on the first response. The Chinese homepage can paint as it is parsed;
the English template is selected before revealing English content. The hero picture selects a
480, 960 or 1440 pixel WebP for the current layout, screen density, language and theme. Mouse
trail code loads on mouse movement and installer lookup code loads on installer selection.

## Development

Use Node.js 24+ and pnpm 11. Install from the repository root:

```bash
pnpm install
pnpm --filter @loop/website dev
```

Vite prints the local preview address. No Loop backend or model configuration is needed.

## Validation

Run website checks independently from application checks:

```bash
pnpm --filter @loop/website typecheck
pnpm --filter @loop/website check
```

Select tests for the changed components, for example:

```bash
pnpm --filter @loop/website exec vitest run src/components/Interfaces.test.tsx
```

The independent website CI runs all website tests. Application tests do not include this directory.

## Build and deployment

```bash
WEBSITE_ORIGIN=https://codewithloop.com pnpm --filter @loop/website build --base=/
pnpm --filter @loop/website preview
```

Deploy only `website/dist/` to a static host. No runtime server or credentials are needed. The production website is [codewithloop.com](https://codewithloop.com/). Public builds use `WEBSITE_ORIGIN=https://codewithloop.com` and `--base=/` so assets, navigation, canonical URLs and SEO metadata target the domain root. Alternative static hosts may use an explicit subdirectory base or `build --base=./` for portable relative asset URLs.

The [Website workflow](../.github/workflows/website.yml) builds and validates pull requests
that match its path filters. Pull requests receive no deployment credentials and publish nothing.
Merging to `main` publishes only when the push matches those same filters. These cover website
files, release snapshots, shared manifests, build and scanning tools, the social preview and
the workflow itself. Successful Release runs and manual Website runs on `main` also publish.

The workflow checks published npm versions, builds the website once and scans the output.
The Cloudflare job verifies the archive against the build's SHA-256 digest and deploys it
using the same source revision. After a successful deployment, the job submits URLs from
the deployed sitemap to IndexNow if the repository variable `INDEXNOW_KEY` is set.

## Cloudflare deployment

1. Restrict the GitHub environment `website` to `main`. Set its environment secrets
   `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. Use a dedicated website token
   with Workers Scripts Edit on the intended account. This permission can cover other Workers.
   Only the Wrangler deployment step receives these credentials.
2. Review the [Wrangler configuration](wrangler.jsonc). The single target is `loop-website`.
   Manage the custom domain `codewithloop.com`, DNS and redirects in Cloudflare.
   Keep `workers.dev` and preview URLs disabled.
3. Check the **Website** run after merging. The build enforces the 20,000-file and 25 MiB
   per-file limits and runs a Wrangler dry run without credentials. Verify the homepage,
   documentation and redirects on the production domain after deployment.
4. To retry from the latest `main`, run **Actions → Website → Run workflow**.
   To roll back, restore a known good Worker version in Cloudflare.

For a local check after installing workspace dependencies, run the following from the root.
These commands leave the deployed website unchanged.

```bash
set -e
LOOP_PUBLISHED_VERSIONS=$(node scripts/published-release-versions.mjs)
export LOOP_PUBLISHED_VERSIONS
NODE_ENV=production WEBSITE_ORIGIN=https://codewithloop.com pnpm --filter @loop/website build --base=/
node website/scripts/check-cloudflare-assets.ts
pnpm check:sensitive --artifacts website/dist
pnpm --filter @loop/website exec wrangler deploy --dry-run --config wrangler.jsonc
pnpm --filter @loop/website exec wrangler dev --local --ip 127.0.0.1
```

Check the homepage, Docs, both blog languages, a missing URL (HTTP 404), `robots.txt` and
`sitemap.xml` at the local address. Stop the local server with Ctrl+C.

## Page and content maintenance

[App](src/App.tsx) composes the header, hero, capabilities, interface examples and footer. Edit English copy in [en.ts](src/i18n/en.ts) and Chinese copy in [zh.ts](src/i18n/zh.ts). [translations.ts](src/translations.ts) assembles the dictionaries and exports their shared types; both languages must contain the same translation keys. Edit components in [src/components](src/components/), and shared colors in [theme.css](src/theme.css). Keep component styles and tests alongside the component.

- The header contains the theme-aware Loop mark, wordmark, plain-text Docs / Changelog / Blog links, GitHub repository link and language switch. At widths up to 700px, the brand, GitHub link and language switch share the first row, with navigation wrapping on a separate row so all controls remain visible. On scroll it smoothly compacts and floats below the top edge with rounded corners and a translucent surface. All pages share the same animation and stable blog-aligned width. Reduced motion disables transitions.
- The hero offers desktop downloads on screens wider than 700px. The menu shows the newest available version above the Apple Silicon, Intel Mac and Windows choices. Each platform lists its requirements and links to the matching GitHub installer when available, or to the GitHub releases page otherwise. The browser follows each link without querying a release API.
- The hero contains the startup command and a narrower, centered product screenshot. Its animated cloud background and mouse character trail respect reduced motion; the trail excludes text, controls and the product preview.
- Three capability rows promote model/provider choice, control over longer tasks, and MCP/Skills integrations. Desktop rows alternate image placement with bottom-aligned copy; mobile layouts stack copy above the preview. The feature section uses system fonts, while the rest of the page uses local Montserrat with system Chinese fallbacks.
- The interface section places centered copy above an 880-pixel command workbench. Its entry-choice sentence starts on a separate line. Web, CLI and SDK tabs share a fixed-height panel with internal code scrolling. Web shows the startup command, CLI shows interactive DeepSeek startup, and SDK shows a complete DeepSeek call with cleanup. Terminal panels remain dark; TypeScript uses theme-aware CSS syntax colors without a highlighting dependency. Review examples and documentation links manually when contracts change.
- The shared footer shows copyright and local privacy and terms dialogs on every page, without a Blog link. External documentation links open in new tabs.

Product changes do not regenerate homepage copy, examples or assets. Published Docs and
Changelog update after successful releases; working-tree docs and Unreleased entries never
become website content. The site does not run displayed code examples.

## Product media

Product media captures the real Loop interface with fictional demo data. Capture tools remain separate from website source, dependencies, development and builds. Asset notices document the scenes, provenance and update requirements.

| Media                                                | Frames per language/theme | Dimensions | Notice                                              |
| ---------------------------------------------------- | ------------------------- | ---------- | --------------------------------------------------- |
| Hero product preview                                 | 1                         | 1440 × 800 | [Product](public/product/NOTICE.md)                 |
| Provider configuration and model/effort selection    | 5                         | 1000 × 660 | [Providers](public/provider-demo/NOTICE.md)         |
| Queues, steering, Stop/Resume and context compaction | 9                         | 1056 × 696 | [Workflow](public/workflow-demo/NOTICE.md)          |
| STDIO/HTTP MCP and project Skills                    | 4                         | 1020 × 684 | [MCP and Skills](public/integration-demo/NOTICE.md) |

Every scene has Chinese/English and native Light/Dark variants. Captures exclude scrollbars, surrounding backing margins and metadata. Animation previews fill their containers without additional borders or letterboxing; proportional corner clipping removes residual captured backgrounds at every display size. Preserve scene names, dimensions and paired variants when replacing assets, with each file below 250 KB.

Provider and MCP/Skills sequences loop over 18 seconds; the workflow sequence loops over 31 seconds. Each has a compact play/pause control without scene navigation. Reduced motion keeps frames static; hidden or offscreen previews stop advancing. Only the current frame has image URLs initially. Visible, playing previews request one upcoming frame at a time and retain visited frames for reuse. Playback waits for both the current and upcoming images to load; failed images keep the current scene visible. Language and theme changes reset image readiness.

Maintain brand copies deliberately and preserve the [brand notice](public/brand/NOTICE.md), [font notice](public/fonts/README.md) and [font license](public/fonts/OFL.txt).

## Themes and languages

The live system color scheme selects native product captures through media-qualified picture sources, including during playback, without a reload or playback reset. Capture each product theme directly rather than recoloring with filters. Code-rendered visuals use shared theme colors. The page and browser toolbar remain theme-aware without JavaScript.

The first preferred browser language selects Chinese or English before first paint. The language switch updates copy, product assets, accessible labels and metadata in place. Manual selection lasts for the current page and is not stored in cookies or local storage. Reloading returns to browser preference outside the blog. Blog URLs explicitly select Chinese or English, including on reload.

Production contains Chinese static HTML and an inert English template outside the blog; English blog URLs render English static HTML. A small bootstrap selects the initial markup and metadata before React hydrates it. Chinese content remains available without JavaScript; copying, language switching and tab selection require JavaScript. Development uses client rendering.

### Optional anonymous analytics

Analytics defaults to off. The website workflow maps two optional repository variables, `ANALYTICS_ORIGIN` and `ANALYTICS_SITE_KEY`, to their `VITE_` equivalents at build time. Both are public. Use a canonical HTTPS origin without a trailing slash and the public key for an invisible Cloudflare Turnstile widget registered to the site hostname. Keep all server credentials out of website builds. Omit the variables and rebuild to disable this feature.

When configured, Privacy Policy includes an unchecked choice for this tab. The site remembers opt-in in session storage. Do Not Track or Global Privacy Control disables reporting. Only consenting tabs load the challenge script. Unchecking cancels pending requests and discards the current summary. Turnstile processes network information to prevent abuse.

Each route or language view has one best-effort summary, sent on the first navigation, background transition or 30-second timeout. Actions after submission are omitted. Browsers can discard requests on exit. The payload contains the page category, language, repository click, download menu and selection, copy outcome and a fresh random batch ID. It excludes URLs, article titles, query strings, clipboard text and persistent visitor identifiers. Counts measure actions, not completed installs or unique visitors.

The browser requests a 60-second grant for the summary at `/v1/guest/site` and posts identical bytes to `/v1/site`. The proof is scoped to the `loop_analytics` action. Both requests omit cookies and referrers. The credential stays in memory and a failed request drops the summary. See [the client](src/analytics.ts) and [tests](src/analytics.test.ts).

## Architecture and repository integration

Shared Brand, ExternalLink, SectionHeading, FeatureCard and CopyCommand components own repeated presentation. LanguageProvider manages language and metadata; ProductScreenshot owns native theme selection; InterfaceWorkbench owns tab selection. Hooks own copying, header scrolling and demo playback. HeroPointer separates browser lifecycle from character-field calculations.

The website architecture checks cover colocated styles/tests, a 150-line component limit, static local imports, declared dependencies and cycles. Translation dictionaries are data. No website module is imported by the application, and website code does not import application packages.

Repository integration includes build-time release snapshots and tooling, workspace registration,
the shared lockfile and the independent website workflow. Application runtime and SDK never
import website code. Application builds and published package contents exclude website assets.

[The build script](scripts/build.mjs) runs client and temporary server builds, renders [prerender.tsx](src/prerender.tsx) into the HTML template, and removes temporary output in a finally block. Only client assets and static HTML remain in `dist`; no server is deployed.

## Blog

The blog lives at `/blog/` and shares the website language switch and theme colors for the page, cards, search field and illustrations. The index has no introductory copy or article count; search sits beside the archive heading below the cards. It uses up to
three columns; the newest article spans two, then becomes full-width in the two-column
layout and a single card on phones. Home sections, navigation, footer, Docs, Changelog,
Blog and their nested or missing pages share a 1400px container with 32px desktop /
20px mobile horizontal padding. Article headings use the full content width; article
bodies fill the available space, reserving a 240px column only when a section directory
is present. On narrow screens the directory stacks above the body.
Articles have section navigation, code copying and related reading.
Article headers show paired Written by and Published on labels above the author and
localized publication date (作者 / 发布于 in Chinese), with Reading time / 阅读时长
in a third column on the same row. Optional update dates use the same row; columns
wrap on narrow screens.
The local-voice article uses a raster cover illustration. The same artwork appears on its latest card
and to the left of the article summary and byline metadata. On phones the artwork
stacks above the description. BlogIllustration selects artwork
by article slug with bilingual accessible descriptions. Cover artwork uses responsive 480px, 960px and 1536px WebP derivatives; the original PNG remains as the editing source and is not requested by the page. Article screenshots and diagrams
select paired Light/Dark assets; image enlargement preserves the browser-selected source.
Article headers omit category labels. Navigation focus on the article title has no
visible outline; interactive links and controls retain their keyboard focus indicators.

Author paired Markdown files in `content/blog/<slug>.zh.md` and `<slug>.en.md`. Each file
starts with a flat frontmatter block containing `title`, `summary`, `author`, `category`,
`publishedAt` and an explicit boolean `draft`. The category is `engineering`, `product` or
`guides`; dates use `YYYY-MM-DD`. `updatedAt` is optional and cannot precede publication.
Use plain single-line strings or JSON double-quoted strings. Blank lines are allowed. Nested YAML is unsupported.

Public pairs need matching author, category and dates, with both `draft: false`. Incomplete
draft pairs are excluded; incomplete public pairs fail the build. Publishing is controlled
by the draft flag rather than a scheduler. Sort order is publication date descending, then
slug. Reading times are estimated at build time. The first article examines the sequential
Agent loop and its error, cancellation and history boundaries in Chinese and English.

Markdown disables raw HTML and unsafe link schemes. Internal links start with `blog/`,
`docs/` or `changelog/`; section links use `#heading-id`. Put raster images in
`public/blog/<slug>/` and reference them relative to that directory, with alt text. Missing
assets and path traversal fail validation. External images, SVG embeds and arbitrary HTML
are unsupported. Review images in both themes; product captures need native theme pairs.
Code fences display a language label and copy action. Images open a native modal dialog;
Escape closes it and native focus returns to the opener.

Production contains both static article translations; browser bundles contain only the
article index and section metadata. The temporary SSR build separates blog and release content into dedicated chunks so the render entry does not grow with article bodies. Internal article navigation loads both translations
from static HTML while retaining the current page until the response succeeds. Language
changes then update the article without another request. Back/Forward restores recorded
scroll positions; failed requests fall back to ordinary page navigation.

Set `WEBSITE_ORIGIN` to the public HTTPS origin at build time to emit canonical URLs,
Open Graph URLs and `sitemap.xml`, including the configured deployment base. The homepage also
includes WebSite, Organization, SoftwareApplication, and SoftwareSourceCode JSON-LD. Its software
version comes from the newest npm-confirmed release snapshot. Open Graph identifies the site as
Loop and uses the language of each page. Without a public origin,
preview builds omit public URLs and the sitemap. Public SEO builds reject relative bases;
use an explicit root-relative base for a public deployment. All articles include title,
description, article dates and BlogPosting structured data. Chinese blog routes use blog/ and English routes use en/blog/, including article pages. Each URL renders its own language, self-canonical and reciprocal zh-CN/en/x-default hreflang links. Explicit blog URLs take precedence over browser language; the shared language switch updates the blog URL. RSS is not implemented. The output includes `404.html`; configure the static host to serve it with a
404 status for missing paths rather than rewrite them to the homepage. Cloudflare serves the generated 404.html with a root asset base and a noindex directive. The custom-domain deployment serves robots.txt and sitemap.xml at the domain root. Development and
Vite preview fallback routing do not establish production HTTP status behavior.

The latest two-column list card uses the expanded article component: category/date strip, title, summary, author/reading time and illustration. Other grid cards use its compact form without the illustration. Expanded cards stack the illustration below the text on phones.

A headerless article table below the cards groups publication date and category on the left, followed by title, author and right-aligned reading time. It follows the shared language, with search beside the All articles heading and a centered View more button that appends 10 rows at a time until all results are visible. Search filters the table and resets the visible rows to the first 10; search results use the same incremental pagination. The cards remain visible. The table scrolls horizontally on narrow screens. Titles link to the corresponding article.

The source index is [content/blog/index.jsonl](content/blog/index.jsonl), maintained alongside the Markdown articles. Each line is one bilingual article record containing its slug and listing metadata, without HTML or section headings. Records are ordered by publication date descending, then slug.

When adding, updating, deleting or changing publication status of an article, the agent must directly update content/blog/index.jsonl in the same change. Add or remove its bilingual record and synchronize titles, summaries, dates, authors, categories and estimated reading times. Keep records ordered by publication date descending, then slug; exclude drafts. Reading time is at least one minute, rounding up the Markdown body word count divided by 400 for Chinese or 220 for English. Count each Han character or contiguous run of other letters/numbers as one word.

Development and builds validate the maintained index against the published Markdown pairs. Missing, duplicate, reordered or stale records fail validation and identify the index to update. Builds never rewrite the source index; there is no index-generation command.

Blog cards and the archive use this maintained index through virtual:blog-index for search and View more pagination. Builds also export a public blog/index.json copy. The index is bundled for initial rendering, so pagination does not fetch Markdown or request additional pages. Article bodies remain in their static article pages.

The production build targets `https://codewithloop.com` with the root base `/`. Keep these workflow settings aligned with the Cloudflare custom domain. Rerun the Website workflow after a domain change to regenerate all asset paths and public metadata. Public builds emit robots.txt, reciprocal blog hreflang links and a default social preview image, in addition to canonical URLs and the sitemap. The build copies the existing [social preview](../docs/assets/readme/social-preview.png) into dist/social-preview.png; no duplicate source image is maintained in website/public. Blog images use local assets and no-referrer.
