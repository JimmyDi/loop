import type { VoiceComponent } from "../resources/resource-types";

export type ReviewedVoiceArchive = {
  filename: string;
  bytes: number;
  expandedBytes: number;
  sha256: string;
};

export type ReviewedVoiceComponent = Omit<VoiceComponent, "archive" | "runtimeArchive"> & {
  archive: ReviewedVoiceArchive;
  runtimeArchive?: ReviewedVoiceArchive;
};

export type VoiceReleaseScanInput = {
  files: readonly Pick<VoiceComponent["files"][number], "path">[];
};
