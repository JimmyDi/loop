export type DownloadPolicy = Readonly<{
  // Keys are trusted starting origins. Each list grants additional redirect destinations only.
  redirectsByOrigin: Readonly<Record<string, readonly string[]>>;
  maxRedirects: number;
  // Each entry authorizes one retry. An empty schedule disables automatic retries.
  retryDelaysMs: readonly number[];
  maxRetryDelayMs: number;
  // A manifest uses a deadline. File transfers refresh this timer after each write.
  timeoutMs: number;
}>;

export const downloadDefaults = {
  maxRedirects: 5,
  retryDelaysMs: [500, 1000],
  maxRetryDelayMs: 60_000,
  timeoutMs: 60_000,
} as const;

export const releaseDownloads: DownloadPolicy = {
  ...downloadDefaults,
  redirectsByOrigin: {
    "https://github.com": [
      "https://release-assets.githubusercontent.com",
      "https://objects.githubusercontent.com",
    ],
  },
};

export const installationIdleTimeoutMs = 3_600_000;

export const retryDelay = (policy: DownloadPolicy, retry: number, retryAfterMs: number) => {
  const delay = policy.retryDelaysMs[retry];
  if (delay === undefined) return undefined;
  return Math.min(policy.maxRetryDelayMs, Math.max(delay, retryAfterMs));
};
