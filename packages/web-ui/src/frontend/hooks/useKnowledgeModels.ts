import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { knowledgeModelsReady, type ModelStatus } from "../../shared/knowledge";
import { api, command } from "../lib/api";

const modelKey = ["knowledge-models"];

export const useKnowledgeModels = (ocr = false) => {
  const queryKey = ocr ? [...modelKey, "ocr"] : modelKey;
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      api<ModelStatus>(ocr ? "/knowledge/models?group=ocr" : "/knowledge/models", { signal }),
    refetchInterval: ({ state }) => (state.data?.phase === "installing" ? 900 : false),
    retry: false,
    staleTime: 0,
  });
  const ready = !ocr && knowledgeModelsReady(query.data);
  useEffect(() => {
    if (ready) {
      void client.invalidateQueries({ queryKey: ["task-sources"] });
    }
  }, [client, ready]);
  const mutation = useMutation({
    mutationFn: (action: "installModels" | "pauseModels" | "uninstallModels") =>
      command<ModelStatus>("/knowledge", ocr ? { action, group: "ocr" } : { action }),
    onSuccess: async (status) => {
      await client.cancelQueries({ queryKey, exact: true });
      client.setQueryData(queryKey, status);
    },
    onSettled: (_status, error, action) => {
      if (action === "uninstallModels") {
        if (!ocr) void client.invalidateQueries({ queryKey: [...modelKey, "ocr"] });
        if (error) void client.invalidateQueries({ queryKey });
        if (!ocr) void client.invalidateQueries({ queryKey: ["task-sources"] });
      }
      void client.invalidateQueries({ queryKey: ["library"] });
    },
  });
  return { query, mutation };
};
