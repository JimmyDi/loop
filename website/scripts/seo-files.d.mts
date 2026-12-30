import type { BlogPost } from "../src/blog/types";

interface ReleaseSummary {
  version: string;
  date?: string;
  pages: {
    slug: string;
    title: string;
    group?: string;
    summary?: string;
  }[];
}

export const normalizeIndexNowKey: (value: string | undefined) => string | undefined;

export const buildRobotsTxt: (origin: string, base: string) => string;

export const resolveRouteLastMod: (
  route: string,
  releases: readonly ReleaseSummary[],
  blogPosts: readonly BlogPost[],
) => string | undefined;

export const buildSitemapXml: (
  routes: Iterable<string>,
  origin: string,
  base: string,
  releases: readonly ReleaseSummary[],
  blogPosts: readonly BlogPost[],
) => string;

export const buildLlmsTxt: (
  origin: string,
  base: string,
  releases: readonly ReleaseSummary[],
  blogPosts: readonly BlogPost[],
) => string;
