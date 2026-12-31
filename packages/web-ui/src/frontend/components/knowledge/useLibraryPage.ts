import { type QueryKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import {
  embeddingPollInterval,
  type LibraryIndexStatus,
  type LibrarySnapshot,
  type ModelStatus,
} from "../../../shared/knowledge";
import { api } from "../../lib/api";
import { useSettings } from "../../state/settings-store";

const patchStatuses = (page: LibrarySnapshot, changes: LibraryIndexStatus[]) => {
  const updates = new Map(changes.map((change) => [change.id, change]));
  const documents = page.documents.map((doc) => {
    const update = updates.get(doc.id);
    return update ? { ...doc, ready: update.ready, embedding: update.embedding } : doc;
  });
  return { ...page, documents };
};

const useLibraryProgress = (key: QueryKey, page?: LibrarySnapshot) => {
  const client = useQueryClient();
  useEffect(() => {
    if (!page) return;
    const installing = page.models?.phase === "installing";
    const interval = installing ? 900 : embeddingPollInterval(page.documents);
    if (!interval) return;
    const ids = page.documents
      .filter((doc) => doc.embedding && !doc.embedding.failed)
      .map((doc) => doc.id);
    const abort = new AbortController();
    const { signal } = abort;
    const poll = async () => {
      try {
        if (installing) {
          const models = await api<ModelStatus>("/knowledge/models", { signal });
          if (!signal.aborted && models.phase !== "installing") {
            await client.invalidateQueries({ queryKey: key });
          }
        } else {
          const changes = await api<LibraryIndexStatus[]>("/knowledge", {
            method: "POST",
            body: JSON.stringify({ action: "indexStatus", ids }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
          });
          if (signal.aborted || client.getQueryData(key) !== page) return;
          if (changes.length !== ids.length) await client.invalidateQueries({ queryKey: key });
          else {
            client.setQueryData(key, patchStatuses(page, changes));
            if (page.nextCursor && changes.some((item) => item.embedding?.failed))
              await client.invalidateQueries({ queryKey: key });
          }
        }
      } catch {
        // Preserve the page on transient errors and retry on the next tick.
      } finally {
        if (!signal.aborted) timer = setTimeout(poll, interval);
      }
    };
    let timer = setTimeout(poll, interval);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [client, key, page]);
};

export const useLibraryPage = () => {
  const settingsOpen = useSettings((state) => !!state.section);
  const [query, changeQuery] = useState("");
  const [ascending, changeOrder] = useState(false);
  const [cursors, setCursors] = useState<string[]>([]);
  const [checked, setChecked] = useState<string[]>([]);
  const filter = query.trim();
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(filter), 200);
    return () => clearTimeout(timer);
  }, [filter]);
  const cursor = cursors.at(-1);
  const params = new URLSearchParams();
  if (filter) params.set("q", filter);
  if (ascending) params.set("order", "asc");
  const scope = params.toString();
  if (cursor) params.set("cursor", cursor);
  const url = params.size ? "/knowledge?" + params : "/knowledge";
  const key = useMemo(() => ["library", scope, cursor], [scope, cursor]);
  const enabled = !settingsOpen && (!filter || filter === settled);
  const list = useQuery({
    enabled,
    queryKey: key,
    queryFn: ({ signal }) => api<LibrarySnapshot>(url, { signal }),
    // Keep the table in place during page turns, but hide results for a different search or order.
    placeholderData: (data, previous) =>
      data && previous?.queryKey[1] !== scope ? { ...data, documents: [], total: 0 } : data,
    gcTime: 0,
    staleTime: 0,
  });
  const page = list.isPlaceholderData ? undefined : list.data;
  useLibraryProgress(key, enabled && !list.isFetching ? page : undefined);
  const documents = list.data?.documents;
  const rows = useMemo(() => documents?.filter((doc) => !doc.embedding?.failed) ?? [], [documents]);
  const navigate = (next: string[]) => {
    setChecked([]);
    setCursors(next);
  };
  useEffect(() => {
    if (cursor && page && !rows.length && !list.isFetching) {
      setCursors((previous) => previous.slice(0, -1));
      setChecked([]);
    }
  }, [cursor, page, rows.length, list.isFetching]);
  const selected = rows.filter((row) => checked.includes(row.id)).map((row) => row.id);
  const pageNumber = cursors.length + 1;
  const hidden = (documents?.length ?? 0) - rows.length;
  const total = Math.max(0, (list.data?.total ?? 0) - hidden);
  return {
    rows,
    indexStatuses: enabled ? page?.documents : undefined,
    selected,
    setChecked,
    models: list.data?.models,
    limits: list.data?.limits,
    loading: list.isPending || list.isPlaceholderData,
    error: list.error,
    query,
    setQuery: (value: string) => {
      changeQuery(value);
      navigate([]);
    },
    ascending,
    setAscending: (value: boolean) => {
      changeOrder(value);
      navigate([]);
    },
    pageKey: url,
    pageNumber,
    total,
    pages: list.data?.pageSize
      ? Math.max(pageNumber, Math.ceil(total / list.data.pageSize))
      : pageNumber,
    hasNext: !!page?.nextCursor,
    next: () => page?.nextCursor && navigate([...cursors, page.nextCursor]),
    previous: () => navigate(cursors.slice(0, -1)),
  };
};
