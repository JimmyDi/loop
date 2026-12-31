import type { KnowledgeLibrary } from "@loop/coding-agent";
import { HttpError } from "../http/errors";

export const readPage = (library: KnowledgeLibrary, params: URLSearchParams) => {
  const order = params.get("order") ?? "desc";
  if (order !== "asc" && order !== "desc") throw new HttpError(400, "invalid_order");
  try {
    return library.page({
      excludeFailed: true,
      search: params.get("q") ?? "",
      ascending: order === "asc",
      cursor: params.get("cursor") ?? undefined,
      limit: params.has("limit") ? Number(params.get("limit")) : undefined,
    });
  } catch (error) {
    if (error instanceof Error && ["invalid_cursor", "invalid_limit"].includes(error.message))
      throw new HttpError(400, error.message);
    throw error;
  }
};
