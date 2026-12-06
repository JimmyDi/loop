import { afterEach, expect, test, vi } from "vitest";

import { resolveDesktopDownloads } from "./desktop-download";
import { desktopReleases } from "./desktop-releases-url";

const release = (provider: keyof typeof desktopReleases, version: string, state = "uploaded") => {
  const tag_name = "desktop-v" + version;
  const name = "darwin-aarch64-Loop_" + version + "_aarch64.dmg";
  return {
    tag_name,
    assets: [
      {
        name,
        state: provider === "github" ? state : undefined,
        browser_download_url: desktopReleases[provider] + "/download/" + tag_name + "/" + name,
      },
    ],
  };
};

afterEach(() => vi.unstubAllGlobals());

test("selects the newest valid installer per source across release pages", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("https://gitee.com")) return Response.json([release("gitee", "0.11.0")]);
      if (new URL(url).searchParams.get("page") === "2")
        return Response.json([release("github", "1.2.0")]);
      const wrongHost = release("github", "2.0.0");
      wrongHost.assets[0].browser_download_url = "https://example.com/installer";
      return Response.json(
        [
          release("github", "1.10.0", "new"),
          { ...release("github", "3.0.0"), draft: true },
          wrongHost,
          release("github", "1.0.0"),
        ],
        { headers: { Link: '<https://api.github.com/next>; rel="next"' } },
      );
    }),
  );

  const { github, gitee, version } = await resolveDesktopDownloads();
  expect(version).toBe("1.2.0");
  expect(github["darwin-aarch64"]).toEqual({
    version: "1.2.0",
    url: release("github", "1.2.0").assets[0].browser_download_url,
  });
  expect(gitee["darwin-aarch64"]?.version).toBe("0.11.0");
  expect(gitee["darwin-x86_64"]).toBeUndefined();
});

test("keeps Gitee usable when the GitHub lookup fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.startsWith("https://gitee.com")
        ? Response.json([release("gitee", "0.11.0")])
        : new Response(null, { status: 503 }),
    ),
  );
  const downloads = await resolveDesktopDownloads();
  expect(downloads.version).toBe("0.11.0");
  expect(downloads.github).toEqual({});
  expect(downloads.gitee["darwin-aarch64"]?.url).toContain("gitee.com");
});
