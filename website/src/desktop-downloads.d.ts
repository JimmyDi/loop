import type { DesktopDownloads } from "./desktop-download";

declare global {
  const __DESKTOP_DOWNLOADS__: DesktopDownloads | undefined;
}
