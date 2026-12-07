import { afterEach, expect, test, vi } from "vitest";

import { resolveDesktopDownloads } from "./desktop-download";
import { desktopReleasesUrl } from "./desktop-releases-url";

const release = (version: string, state = "uploaded") => {
  const tag_name = "desktop-v" + version;
  const name = "darwin-aarch64-Loop_" + version + "_aarch64.dmg";
  return {
    tag_name,
    assets: [
      {
        name,
        state: state,
        browser_download_url: desktopReleasesUrl + "/download/" + tag_name + "/" + name,
      },
    ],
  };
};

afterEach(() => vi.unstubAllGlobals());

test("selects the newest valid installer across GitHub release pages", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (new URL(url).searchParams.get("page") === "2") return Response.json([release("1.2.0")]);
      const wrongHost = release("2.0.0");
      wrongHost.assets[0].browser_download_url = "https://example.com/installer";
      return Response.json(
        [
          release("1.10.0", "new"),
          { ...release("3.0.0"), draft: true },
          wrongHost,
          release("1.0.0"),
        ],
        { headers: { Link: '<https://api.github.com/next>; rel="next"' } },
      );
    }),
  );

  const { installers, version } = await resolveDesktopDownloads();
  expect(version).toBe("1.2.0");
  expect(installers["darwin-aarch64"]).toEqual({
    version: "1.2.0",
    url: release("1.2.0").assets[0].browser_download_url,
  });
});

test("falls back to the releases page when the GitHub lookup fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 503 })),
  );
  const downloads = await resolveDesktopDownloads();
  expect(downloads.version).toBeUndefined();
  expect(downloads.installers).toEqual({});
});
