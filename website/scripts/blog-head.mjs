const escape = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

const jsonLd = (id, data) =>
  '<script id="' +
  id +
  '" type="application/ld+json">' +
  JSON.stringify({ "@context": "https://schema.org", ...data }).replaceAll("<", "\\u003c") +
  "</script>";

const homepageData = (url, description, version) => {
  const project = url + "#organization";
  const application = url + "#software";
  const repository = "https://github.com/JimmyDi/loop";
  const npmPackage = "https://www.npmjs.com/package/@loop-harness/loop";
  const license = repository + "/blob/main/LICENSE";
  return {
    "@graph": [
      {
        "@type": "WebSite",
        "@id": url + "#website",
        name: "Loop",
        alternateName: "Loop AI Coding Agent",
        url,
        inLanguage: ["zh-CN", "en"],
        publisher: { "@id": project },
        about: { "@id": application },
      },
      {
        "@type": "Organization",
        "@id": project,
        name: "Loop",
        url,
        logo: new URL("brand/loop-mark-dark.svg", url).href,
        sameAs: [repository, npmPackage],
      },
      {
        "@type": "SoftwareApplication",
        "@id": application,
        name: "Loop",
        alternateName: "Loop AI Coding Agent",
        url,
        description,
        applicationCategory: "DeveloperApplication",
        operatingSystem: ["macOS", "Windows", "Linux"],
        softwareRequirements: "Node.js 24 or newer",
        softwareVersion: version,
        downloadUrl: npmPackage,
        isAccessibleForFree: true,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
        featureList: [
          "Local-first Desktop (macOS/Windows), Web UI, CLI, and TypeScript SDK",
          "Read-only mode with single-action file write approvals and OS process sandboxing",
          "Bring your own model provider, custom gateway, or local endpoint",
          "MCP server orchestration inside an isolated QuickJS CodeMode worker",
          "Reusable SKILL.md workflows and local speech recognition",
        ],
        sameAs: [repository, npmPackage],
        license,
        publisher: { "@id": project },
      },
      {
        "@type": "SoftwareSourceCode",
        "@id": url + "#source",
        name: "Loop",
        codeRepository: repository,
        programmingLanguage: "TypeScript",
        runtimePlatform: "Node.js",
        license,
        targetProduct: { "@id": application },
      },
    ],
  };
};

export const publicOrigin = (value) => {
  if (!value) return undefined;
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    /^(localhost|127\.|\[::1\])/.test(url.hostname)
  )
    throw new Error("WEBSITE_ORIGIN must be a public HTTPS origin.");
  return url.origin;
};

export const routeHead = (html, route, metadata, posts, origin, base) => {
  const language = route.startsWith("en/blog/") ? "en" : "zh";
  const normalized = route.replace(/^en\//, "");
  const post = posts.find((entry) => normalized === "blog/" + entry.slug + "/")?.[language];
  const result = html
    .replace(/<title>[^<]*<\/title>/, () => "<title>" + escape(metadata.title) + "</title>")
    .replace(
      /(<meta\s+name="description"\s+content=")[^"]*("\s*>)/,
      (_, a, b) => a + escape(metadata.description) + b,
    )
    .replace(
      /(<meta\s+property="og:title"\s+content=")[^"]*("\s*>)/,
      (_, a, b) => a + escape(metadata.title) + b,
    )
    .replace(
      /(<meta\s+property="og:description"\s+content=")[^"]*("\s*>)/,
      (_, a, b) => a + escape(metadata.socialDescription) + b,
    )
    .replace('content="website"', 'content="' + (post ? "article" : "website") + '"');
  const url = origin
    ? new URL((base === "./" ? "/" : base) + metadata.canonicalRoute, origin).href
    : undefined;
  let head =
    '<meta property="og:site_name" content="Loop"><meta property="og:locale" content="' +
    escape(metadata.socialLocale) +
    '">';
  if (url) {
    const image = new URL(base + "social-preview.png", origin).href;
    head +=
      '<link rel="canonical" href="' +
      escape(url) +
      '"><meta property="og:url" content="' +
      escape(url) +
      '">' +
      '<meta property="og:image" content="' +
      escape(image) +
      '"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="' +
      escape(image) +
      '">';
    if (!route) {
      head += jsonLd(
        "homepage-structured-data",
        homepageData(url, metadata.description, metadata.softwareVersion),
      );
    } else if (route.startsWith("docs/")) {
      const siteRoot = new URL(base, origin).href;
      head += jsonLd("docs-structured-data", {
        "@type": "TechArticle",
        headline: metadata.title,
        description: metadata.description,
        inLanguage: "en",
        url,
        mainEntityOfPage: url,
        ...(metadata.softwareVersion ? { version: metadata.softwareVersion } : {}),
        ...(metadata.dateModified ? { dateModified: metadata.dateModified } : {}),
        about: { "@id": siteRoot + "#software" },
        publisher: { "@type": "Organization", name: "Loop", url: siteRoot },
      });
    }
    if (normalized.startsWith("blog/")) {
      for (const [locale, prefix] of [
        ["zh-CN", ""],
        ["en", "en/"],
        ["x-default", ""],
      ]) {
        head +=
          '<link rel="alternate" hreflang="' +
          locale +
          '" href="' +
          escape(new URL(base + prefix + normalized, origin).href) +
          '">';
      }
    }
  }
  if (post) {
    head +=
      '<meta property="article:published_time" content="' +
      post.publishedAt +
      '"><meta property="article:modified_time" content="' +
      (post.updatedAt ?? post.publishedAt) +
      '">';
    head += jsonLd("blog-structured-data", {
      "@type": "BlogPosting",
      headline: post.title,
      description: post.summary,
      datePublished: post.publishedAt,
      dateModified: post.updatedAt ?? post.publishedAt,
      inLanguage: language === "zh" ? "zh-CN" : "en",
      author: { "@type": "Organization", name: post.author },
      ...(url ? { mainEntityOfPage: url } : {}),
    });
  }
  return result.replace("</head>", () => head + "</head>");
};
