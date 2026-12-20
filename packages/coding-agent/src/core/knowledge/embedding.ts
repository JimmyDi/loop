import { digest } from "./documents";

export type EmbeddingProvider = {
  id: string;
  embed: (inputs: string[], signal: AbortSignal) => Promise<Float32Array[]>;
};

export const embeddingProvider = (url: string, model: string, key?: string): EmbeddingProvider => {
  const target = new URL(url);
  if (
    target.protocol !== "https:" &&
    !(target.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname))
  )
    throw new Error("Embedding endpoint requires HTTPS or loopback");
  return {
    id: digest(JSON.stringify([url, model])),
    embed: async (input, signal) => {
      const response = await fetch(target, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          ...(key ? { Authorization: "Bearer " + key } : {}),
        },
        body: JSON.stringify({ input, model }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      });
      if (!response.ok) throw new Error("Embedding failed: " + response.status);
      const { data } = (await response.json()) as {
        data: { index: number; embedding: number[] }[];
      };
      if (!Array.isArray(data) || data.length !== input.length)
        throw new Error("Missing embeddings");
      return data
        .sort((a, b) => a.index - b.index)
        .map(({ index, embedding }, i) => {
          if (
            index !== i ||
            !Array.isArray(embedding) ||
            !embedding.length ||
            embedding.length !== data[0]!.embedding.length ||
            !embedding.every(Number.isFinite) ||
            !embedding.some((v) => v !== 0)
          )
            throw new Error("Invalid embedding");
          const vector = Float32Array.from(embedding);
          if (!vector.every(Number.isFinite) || !vector.some((value) => value !== 0))
            throw new Error("Invalid vector");
          return vector;
        });
    },
  };
};
