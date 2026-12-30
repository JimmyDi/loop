const escapeXml = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const normalizeIndexNowKey = (value) => {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (!/^[A-Za-z0-9-]{8,128}$/.test(trimmed)) {
    throw new Error("INDEXNOW_KEY must be 8–128 ASCII letters, digits, or hyphens.");
  }
  return trimmed;
};

export const buildRobotsTxt = (origin, base) => {
  const sitemap = new URL(base + "sitemap.xml", origin).href;
  return [
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "",
    "User-agent: ChatGPT-User",
    "Allow: /",
    "",
    "User-agent: *",
    "Allow: /",
    "",
    "Sitemap: " + sitemap,
    "",
  ].join("\n");
};

export const resolveRouteLastMod = (route, releases, blogPosts) => {
  const latestReleaseDate = releases[0]?.date;
  const normalized = route.replace(/^en\//, "");

  if (normalized === "blog/") {
    const dates = blogPosts
      .map(
        (post) =>
          post.en?.updatedAt ?? post.en?.publishedAt ?? post.zh?.updatedAt ?? post.zh?.publishedAt,
      )
      .filter(Boolean)
      .sort();
    return dates.at(-1) ?? latestReleaseDate;
  }

  if (normalized.startsWith("blog/")) {
    const slug = normalized.slice("blog/".length).replace(/\/$/, "");
    const match = blogPosts.find((post) => post.slug === slug);
    const entry = route.startsWith("en/") ? match?.en : match?.zh;
    return entry?.updatedAt ?? entry?.publishedAt ?? latestReleaseDate;
  }

  if (normalized === "changelog/") {
    return latestReleaseDate;
  }

  if (normalized.startsWith("changelog/")) {
    const version = normalized.slice("changelog/".length).replace(/\/$/, "");
    return releases.find((release) => release.version === version)?.date ?? latestReleaseDate;
  }

  return latestReleaseDate;
};

export const buildSitemapXml = (routes, origin, base, releases, blogPosts) => {
  const items = [...routes].map((route) => {
    const loc = escapeXml(new URL(base + route, origin).href);
    const lastmod = resolveRouteLastMod(route, releases, blogPosts);
    return (
      "<url><loc>" +
      loc +
      "</loc>" +
      (lastmod ? "<lastmod>" + escapeXml(lastmod) + "</lastmod>" : "") +
      "</url>"
    );
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    items.join("") +
    "</urlset>"
  );
};

export const buildLlmsTxt = (origin, base, releases, blogPosts) => {
  const latest = releases[0];
  const link = (route) => new URL(base + route, origin).href;
  const lines = [
    "# Loop",
    "",
    "> Loop is an open-source (Apache 2.0), local-first AI coding agent built in TypeScript. Run it via Desktop (macOS/Windows), local Web UI (`npx @loop-harness/loop web`), CLI, or TypeScript SDK (`@loop-harness/loop`) with your chosen model provider, read-only single-action file write approvals, OS sandboxing, MCP with QuickJS CodeMode, and reusable Skills.",
    "",
    "## Links",
    "",
    `- Website: ${link("")}`,
    `- Documentation (v${latest?.version ?? ""}): ${link("docs/getting-started/")}`,
    `- Changelog: ${link("changelog/")}`,
    `- Blog (English): ${link("en/blog/")}`,
    "- GitHub Repository: https://github.com/JimmyDi/loop",
    "- npm Package: https://www.npmjs.com/package/@loop-harness/loop",
    "",
  ];

  if (blogPosts.length) {
    lines.push("## Engineering Blog (English)", "");
    for (const post of blogPosts) {
      const en = post.en;
      if (!en) continue;
      lines.push(`- [${en.title}](${link("en/blog/" + post.slug + "/")}): ${en.summary}`);
    }
    lines.push("");
  }

  if (latest?.pages?.length) {
    lines.push(`## Documentation (v${latest.version})`, "");
    const groups = new Map();
    for (const page of latest.pages) {
      const group = page.group || "Overview";
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(page);
    }
    for (const [group, pages] of groups) {
      lines.push(`### ${group}`, "");
      for (const page of pages) {
        const suffix = page.summary ? `: ${page.summary}` : "";
        lines.push(`- [${page.title}](${link("docs/" + page.slug + "/")})${suffix}`);
      }
      lines.push("");
    }
  }

  return lines.join("\n").trimEnd() + "\n";
};
