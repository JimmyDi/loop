import { createContext } from "react";
import { useQuery } from "@tanstack/react-query";

import type { BrowserSessionStatus } from "../../shared/browser-settings";
import { api } from "../lib/api";

export const HeadlessBrowserSessions = createContext<readonly BrowserSessionStatus[]>([]);

export const useHeadlessBrowserSessions = (enabled = true) =>
  useQuery({
    queryKey: ["headless-browser-sessions"],
    queryFn: ({ signal }) =>
      api<BrowserSessionStatus[]>("/settings/browser?view=status", { signal }),
    enabled,
    staleTime: 1500,
    refetchInterval: 1500,
    retry: false,
  });
