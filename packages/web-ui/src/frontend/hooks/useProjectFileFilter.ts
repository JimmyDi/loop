import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type { ProjectFileSearch } from "../../shared/project-files";
import { api } from "../lib/api";
import { projectFileSearchUrl } from "../lib/project-files";

export const useProjectFileFilter = (sessionId: string, visible: boolean) => {
  const client = useQueryClient();
  useEffect(() => {
    if (!visible) return;
    void client.prefetchQuery({
      queryKey: ["project-file-search-prewarm", sessionId],
      queryFn: ({ signal }) =>
        api<ProjectFileSearch>(projectFileSearchUrl(sessionId, ""), { signal }),
      staleTime: 30_000,
      retry: false,
    });
  }, [client, sessionId, visible]);
  const [value, setValue] = useState("");
  const term = value.trim().toLowerCase();
  const { query, debounced } = useProjectFileSearch(sessionId, term, visible);
  return {
    value,
    setValue,
    active: !!term,
    pending: term !== debounced || query.isPending,
    error: query.error,
    retry: query.refetch,
    truncated: query.data?.truncated,
    term,
    data: query.data,
  };
};

export const useProjectFileSearch = (sessionId: string, term: string, visible: boolean) => {
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term), 200);
    return () => clearTimeout(timer);
  }, [term]);
  const query = useQuery({
    queryKey: ["project-file-search", sessionId, term],
    queryFn: ({ signal }) =>
      api<ProjectFileSearch>(projectFileSearchUrl(sessionId, term), { signal }),
    enabled: visible && !!term && term === debounced,
    gcTime: 30_000,
    retry: false,
  });
  return { query, debounced };
};
