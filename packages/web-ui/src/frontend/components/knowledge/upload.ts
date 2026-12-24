import { isKnowledgeFile } from "../../../shared/knowledge";
import { api } from "../../lib/api";

export const upload = async (file: File, maxBytes: number) => {
  if (!isKnowledgeFile(file.name) || file.size > maxBytes) throw new Error("format");
  return api("/knowledge/upload?" + new URLSearchParams({ name: file.name }), {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
};
