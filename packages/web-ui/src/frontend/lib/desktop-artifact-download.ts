type DownloadWindow = Window & {
  __LOOP_ARTIFACT_DOWNLOAD_STATUS__?: boolean;
  __TAURI_INTERNALS__?: { invoke(command: string): Promise<void> };
};

const bridge = () => {
  const desktop = globalThis.window as DownloadWindow | undefined;
  return desktop?.__LOOP_ARTIFACT_DOWNLOAD_STATUS__ ? desktop.__TAURI_INTERNALS__ : undefined;
};

export const hasDesktopArtifactDownloads = () => Boolean(bridge());

export const openArtifactDownloads = async () => {
  const native = bridge();
  if (!native) throw new Error("Desktop downloads unavailable");
  await native.invoke("open_artifact_downloads");
};

export const artifactDownloadEvent = "loop:artifact-download";
