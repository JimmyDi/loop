type DownloadErrorCode =
  | "assets_unavailable"
  | "download_failed"
  | "download_timeout"
  | "download_incomplete"
  | "download_range_invalid"
  | "download_size_invalid"
  | "download_source_rejected"
  | "download_redirect_limit"
  | "resource_path_invalid"
  | "resource_integrity_failed"
  | "invalid_manifest"
  | "disk_space"
  | "invalid_resource";

export class ResourceDownloadError extends Error {
  constructor(
    readonly code: DownloadErrorCode,
    readonly status?: number,
    readonly retryAfterMs = 0,
    options?: ErrorOptions,
  ) {
    super(code, options);
  }

  get retryable(): boolean {
    if (this.code === "download_timeout" || this.code === "download_incomplete") return true;
    if (this.code !== "download_failed") return false;
    return (
      this.status === undefined || this.status === 408 || this.status === 429 || this.status >= 500
    );
  }
}

export const httpDownloadError = (response: Response) => {
  const { status } = response;
  const code = status === 404 || status === 410 ? "assets_unavailable" : "download_failed";
  const retryAfter = response.headers.get("retry-after");
  const requested = Number.isFinite(Number(retryAfter))
    ? Number(retryAfter) * 1000
    : Date.parse(retryAfter ?? "") - Date.now();
  return new ResourceDownloadError(code, status, Math.max(0, requested || 0));
};

export const resourceErrorCode = (error: unknown) => {
  if (error instanceof ResourceDownloadError) return error.code;
  if (error instanceof Error && "code" in error && error.code === "ENOSPC") return "disk_space";
  return undefined;
};
