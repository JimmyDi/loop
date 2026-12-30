import type { Tool } from "@modelcontextprotocol/sdk/types.js";

import type { McpToolDetails } from "./types";

export const declaresWrite = ({ annotations }: Tool) =>
  annotations?.destructiveHint === true || annotations?.readOnlyHint === false;

export const describeMcpHints = ({ annotations }: Tool): string => {
  const hints = (["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const)
    .filter((key) => typeof annotations?.[key] === "boolean")
    .map((key) => key + "=" + annotations?.[key]);
  return hints.length ? "Server hints (unverified): " + hints.join(", ") + ". " : "";
};

export const describeMcpTool = (tool: Tool): McpToolDetails => {
  const { name, description, inputSchema } = tool;
  const properties = new Map(Object.entries(inputSchema.properties ?? {}));
  const required = new Set(inputSchema.required ?? []);
  const parameterNames = new Set([...properties.keys(), ...required]);
  const parameters = [...parameterNames].map((name) => {
    const property = properties.get(name);
    const schema =
      property && typeof property === "object"
        ? (property as { type?: unknown; description?: unknown })
        : undefined;
    const type = schema?.type;
    const types = (Array.isArray(type) ? type : [type]).filter((item) => typeof item === "string");
    return {
      name,
      types,
      required: required.has(name),
      ...(typeof schema?.description === "string" ? { description: schema.description } : {}),
    };
  });
  return { name, description, parameters, ...(declaresWrite(tool) ? { declaresWrite: true } : {}) };
};
