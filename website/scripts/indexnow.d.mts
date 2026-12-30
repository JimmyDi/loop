export const extractSitemapUrls: (xml: string) => string[];

export const buildIndexNowPayload: (
  origin: string,
  base: string,
  key: string,
  urlList: readonly string[],
) => {
  host: string;
  key: string;
  keyLocation: string;
  urlList: readonly string[];
};

export const submitIndexNow: (options: {
  origin: string | undefined;
  base?: string;
  key: string | undefined;
  sitemapPath: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}) => Promise<
  | { skipped: true; reason: string }
  | { skipped: false; status: number; ok: boolean; submitted: number }
>;
