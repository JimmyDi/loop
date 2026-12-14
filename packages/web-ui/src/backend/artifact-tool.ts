import type { AgentTool, SessionManager } from "@loop/coding-agent";

export const createArtifactTool = (manager: SessionManager, agentDir: string): AgentTool => ({
  name: "artifact",
  description: [
    "Manage saved artifacts in the current chat.",
    "Use register with paths to save final deliverables. Pass related workspace files together to keep them in the same batch. Filenames and bytes are preserved.",
    "Use delete with artifact only when the user explicitly asks to delete a registered copy. Use the exact ID if known, otherwise the exact filename. Ask which version to delete if a filename matches multiple items. Workspace files and copies attached to other chats are preserved.",
  ].join(" "),
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["register", "delete"] },
      paths: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        maxItems: 32,
        description: "Workspace file paths. Required for register only.",
      },
      artifact: {
        type: "string",
        minLength: 1,
        description: "Exact artifact ID or filename in this chat. Required for delete only.",
      },
    },
    required: ["action"],
    additionalProperties: false,
  },
  execute: async (args, signal) => {
    signal.throwIfAborted();
    const { action, paths, artifact } = args as {
      action?: string;
      paths?: string[];
      artifact?: string;
    };
    if (action === "register") {
      if (!Array.isArray(paths) || artifact !== undefined)
        throw new Error("Register requires paths and accepts no artifact selector");
      const artifacts = await manager.registerArtifacts(paths, [agentDir]);
      return [
        { type: "text", text: JSON.stringify(artifacts.map(({ id, name }) => ({ id, name }))) },
      ];
    }
    if (action !== "delete") throw new Error("Artifact action must be register or delete");
    if (typeof artifact !== "string" || !artifact || paths !== undefined)
      throw new Error("Delete requires an exact artifact ID or filename and accepts no paths");

    const records = manager.getHeader().artifacts ?? [];
    const match = records.find((item) => item.id === artifact);
    const byName = match ? [match] : records.filter((item) => item.name === artifact);
    if (byName.length > 1)
      throw new Error(
        "Multiple artifacts have that filename. Choose the exact version in Artifacts.",
      );
    const target = byName[0];
    if (!target || !(await manager.deleteArtifact(target.id)))
      throw new Error("Artifact not found in this chat");
    return [{ type: "text", text: "Deleted artifact: " + target.name }];
  },
});
