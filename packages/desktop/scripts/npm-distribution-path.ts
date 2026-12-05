import { posix } from "node:path";

const sharedBrowserChunk = /^web\/assets\/desktop-browser-[\w-]{8}\.js$/;
const desktopAsset = /desktop|tauri|\.exe$|\.dmg$|\.wasm$/;

export const isDesktopDistributionPath = (path: string): boolean =>
  desktopAsset.test(posix.basename(path)) && !sharedBrowserChunk.test(path);
