import type { Api } from "@earendil-works/pi-ai";

export type ProviderProtocol = Api;

export type ProviderModel = {
  id: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  input?: ("text" | "image")[];
  reasoning?: boolean;
};

export type ProviderRuntimeConfig = {
  id: string;
  kind: "builtin" | "custom";
  name: string;
  baseUrl: string;
  api: string;
  models: ProviderModel[];
  authentication: "apiKey" | "none";
  apiKey?: string;
};

export type ProviderCatalogEntry = {
  id: string;
  name: string;
  baseUrl: string;
  api: string;
  models: ProviderModel[];
};
