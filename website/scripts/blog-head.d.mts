import type { BlogPost } from "../src/blog/types";

export const publicOrigin: (value: string | undefined) => string | undefined;

export const routeHead: (
  html: string,
  route: string,
  metadata: {
    title: string;
    description: string;
    socialDescription: string;
    socialLocale: "zh_CN" | "en_US";
    canonicalRoute: string;
    softwareVersion?: string;
    dateModified?: string;
  },
  posts: BlogPost[],
  origin: string | undefined,
  base: string,
) => string;
