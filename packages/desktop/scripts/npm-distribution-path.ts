import { posix } from "node:path";

const sharedDesktopBridgeChunk = /^web\/assets\/desktop-(?:browser|terminal)-[\w-]{8}\.js$/;
const desktopAsset = /desktop|tauri|\.exe$|\.dmg$|\.wasm$/;

export const isDesktopDistributionPath = (path: string): boolean =>
  desktopAsset.test(posix.basename(path)) && !sharedDesktopBridgeChunk.test(path);
