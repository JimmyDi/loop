import type { BrowserDocument } from "./types";

export const failure = (error: string) => ({ error });
export const success = <T>(value: T) => ({ ok: true as const, value });
export const snapshotKey = "__loopBrowserSnapshot";
export const baselineKey = "__loopBrowserBaseline";
export const fileSelectionKey = "__loopBrowserFileSelection";

export const pageDocument = () => document as BrowserDocument;
