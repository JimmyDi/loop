import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { knowledgeModelsReady, type ModelStatus } from "../../shared/knowledge";
import { api, command } from "../lib/api";

const queryKey = ["knowledge-models"];

export const useKnowledgeModels = () => {
  const client = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api<ModelStatus>("/knowledge/models", { signal }),
    refetchInterval: ({ state }) => (state.data?.phase === "installing" ? 900 : false),
    retry: false,
    staleTime: 0,
  });
  const ready = knowledgeModelsReady(query.data);
  useEffect(() => {
    if (ready) {
      void client.invalidateQueries({ queryKey: ["task-sources"] });
    }
  }, [client, ready]);
  const mutation = useMutation({
    mutationFn: (action: "installModels" | "pauseModels") =>
      command<ModelStatus>("/knowledge", { action }),
    onSuccess: async (status) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, status);
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["library"] });
    },
  });
  return { query, mutation };
};
