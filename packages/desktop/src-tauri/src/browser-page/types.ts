import type { SubmissionCheck } from "./submission-check";

export type FileInput = { accept: string; multiple: boolean; directory: boolean };
export type UploadedFile = { name: string; type: string; data: string };
export type FormTarget = { address: string; method: string };

export type ControlInfo = {
  role: string;
  name: string;
  hint?: string;
  expanded?: boolean;
  destination: string | null;
  fillable: boolean;
  file?: FileInput;
  interaction?: "pointer" | "dropzone";
  selector?: string;
};

export type ControlMatch = { el: Element; info: ControlInfo; chain: HTMLIFrameElement[] };
export type ControlReference = ControlMatch & { ref: string; consumed?: boolean };
export type ResolvedControl = {
  el: Element;
  owner: Document;
  info: ControlInfo;
  form?: FormTarget;
  interaction?: ControlInfo["interaction"];
  selector?: string;
  matchesSelector(): boolean;
  readControl(): ControlInfo;
  consume(): void;
};

export type PageRequest = {
  operation: string;
  origin: string;
  address: string;
  reference?: string | null;
  expected?:
    | (Partial<ControlInfo> & {
        form?: FormTarget;
        submissionCheck?: SubmissionCheck;
      })
    | null;
  locator?: { role?: string; text?: string; selector?: string } | null;
  point?: { x?: number; y?: number } | null;
  value?: string | null;
  files?: UploadedFile[] | null;
  deltaY?: number | null;
  waitForText?: string | null;
  since?: string | null;
  wait?: boolean | null;
  key?: string | null;
  code?: string | null;
  modifiers?: string[] | null;
  holdMs?: number | null;
  caret?: string | null;
};

type SnapshotPage = {
  title: string;
  url: string;
  text: string;
  controls: { ref: string }[];
};

export type FileSelectionResult =
  | { status: "selected"; names: string[] }
  | { status: "timed-out" | "cancelled" | "unavailable" };

export type FileSelection = {
  address: string;
  reference: PageRequest["reference"];
  result?: FileSelectionResult;
};

export interface BrowserDocument extends Document {
  __loopBrowserSnapshot?: { href: string; matches: Map<string, ControlReference> };
  __loopBrowserBaseline?: { id: string; page: SnapshotPage; matches: ControlReference[] };
  __loopBrowserFileSelection?: FileSelection;
}
