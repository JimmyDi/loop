import { desktopReleases } from "./desktop-releases-url.ts";

export type DesktopTarget = "darwin-aarch64" | "darwin-x86_64" | "windows-x86_64";
type Provider = keyof typeof desktopReleases;
type Installer = { url: string; version: string };
export type DesktopDownloads = Record<Provider, Partial<Record<DesktopTarget, Installer>>> & {
  version?: string;
};

type Asset = { name: string; state?: string; browser_download_url: string };
type Release = {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: Asset[];
};

const endpoints = {
  github: "https://api.github.com/repos/JimmyDi/loop/releases",
  gitee: "https://gitee.com/api/v5/repos/JimmyDi/loop/releases",
};

const newestFirst = (a: string, b: string) => b.localeCompare(a, "en", { numeric: true });

const readReleases = async (provider: Provider): Promise<Release[]> => {
  const releases: Release[] = [];
  const signal = AbortSignal.timeout(8000);
  for (let page = 1; ; page += 1) {
    const response = await fetch(endpoints[provider] + "?per_page=100&page=" + page, { signal });
    if (!response.ok) throw new Error("Desktop release lookup failed");
    const entries = await response.json();
    if (!Array.isArray(entries)) throw new Error("Invalid desktop release response");
    releases.push(...entries);
    if (!/<[^>]+>;\s*rel="next"/.test(response.headers.get("Link") ?? "")) return releases;
  }
};

const providerDownloads = async (provider: Provider): Promise<DesktopDownloads[Provider]> => {
  const downloads: DesktopDownloads[Provider] = {};
  try {
    const releases = (await readReleases(provider))
      .flatMap((entry) => {
        const match = /^desktop-v(\d+\.\d+\.\d+)$/.exec(entry.tag_name);
        return match && !entry.draft && !entry.prerelease ? [{ entry, version: match[1] }] : [];
      })
      .sort((a, b) => newestFirst(a.version, b.version));
    for (const { entry, version } of releases) {
      const filenames: Record<DesktopTarget, string> = {
        "darwin-aarch64": "darwin-aarch64-Loop_" + version + "_aarch64.dmg",
        "darwin-x86_64": "darwin-x86_64-Loop_" + version + "_x64.dmg",
        "windows-x86_64": "windows-x86_64-Loop_" + version + "_x64-setup.exe",
      };
      for (const target of Object.keys(filenames) as DesktopTarget[]) {
        if (downloads[target]) continue;
        const filename = filenames[target];
        const url = desktopReleases[provider] + "/download/" + entry.tag_name + "/" + filename;
        if (
          entry.assets?.some(
            (asset) =>
              asset.name === filename &&
              asset.browser_download_url === url &&
              (provider === "gitee" || asset.state === "uploaded"),
          )
        )
          downloads[target] = { url, version };
      }
    }
  } catch {
    // The menu links to the provider's releases page when its installer list is unavailable.
  }
  return downloads;
};

export const resolveDesktopDownloads = async (): Promise<DesktopDownloads> => {
  const [github, gitee] = await Promise.all([
    providerDownloads("github"),
    providerDownloads("gitee"),
  ]);
  const [version] = [...Object.values(github), ...Object.values(gitee)]
    .map((installer) => installer.version)
    .sort(newestFirst);
  return { github, gitee, version };
};
