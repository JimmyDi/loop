export type SourceDependency = {
  name: string;
  url: string;
  sha256: string;
};

export type VoiceSourceDependency = SourceDependency & {
  extension?: ".tar.gz" | ".zip";
  licenses: readonly string[];
};
