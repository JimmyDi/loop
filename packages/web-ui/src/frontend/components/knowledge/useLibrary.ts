import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { knowledgeModelsReady, type LibraryIndexStatus } from "../../../shared/knowledge";
import type { SessionSnapshot } from "../../../shared/protocol";
import {
  isTextFileName,
  MAX_TEXT_FILES,
  validTextFiles,
  type PromptFile,
} from "../../../shared/prompt-files";
import { ApiError, command } from "../../lib/api";
import { updateSources } from "../../lib/task-sources";
import { upload } from "./upload";
import { useWorkspace } from "../../state/workspace-store";
import { useLibraryPage } from "./useLibraryPage";
import { useAsyncAction } from "../../hooks/useAsyncAction";

type LibraryAction = "open" | "copy" | "attach" | "remove" | "rename" | "create";
export type Editor = { action: LibraryAction; ids: string[]; name?: string; text?: string };
const path = "/knowledge";
const read = (id: string) => command<PromptFile>(path, { action: "open", id });

const modelsRequired = (error: unknown) =>
  error instanceof ApiError && error.code === "knowledge_models_required";

export const useLibrary = () => {
  const { t } = useTranslation();
  const client = useQueryClient();
  const work = useAsyncAction();
  const page = useLibraryPage();
  const { limits, setQuery, setChecked } = page;
  const modelsReady = !page.error && knowledgeModelsReady(page.models);
  const canImport = modelsReady && !!limits && !work.pending;
  const [editor, setEditor] = useState<Editor>();
  const active = useWorkspace((state) => state.active);
  const maxMiB = limits && limits.documentBytes / (1024 * 1024);
  const reload = () => client.invalidateQueries({ queryKey: ["library"] });
  const run = (operation: () => Promise<void>) =>
    void work.run(async () => {
      try {
        await operation();
      } catch (error) {
        if (modelsRequired(error)) await reload();
        throw error;
      }
    });
  const retryIndex = (id: string) =>
    run(async () => {
      const status = await command<Omit<LibraryIndexStatus, "id">>(path, {
        action: "retryIndex",
        id,
      });
      page.updateStatus({ id, ...status });
    });
  const close = () => {
    setEditor(undefined);
    work.clearError();
  };
  const start = (action: LibraryAction, ids: string[], name?: string) => {
    if (action === "create" && !canImport) return;
    work.clearError();
    if (action === "copy")
      return void work.run(async () => {
        const url = new URL(window.location.href);
        url.search = "";
        url.hash = "knowledge=" + ids[0];
        await navigator.clipboard.writeText(url.href);
      });
    if (action === "open")
      return void work.run(async () => {
        const file = await read(ids[0]!);
        setEditor({ action, ids, ...file });
      });
    setEditor({ action, ids, name });
  };
  useEffect(() => {
    const follow = () => {
      const id = new URLSearchParams(window.location.hash.slice(1)).get("knowledge");
      if (!id) return;
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, "", pathname + search);
      start("open", [id]);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  const attach = async (ids: string[], create: boolean, source: boolean) => {
    if (!source && ids.length > MAX_TEXT_FILES) throw new Error("limit");
    const files = source ? [] : await Promise.all(ids.map(read));
    const target =
      create || !active
        ? {
            id: (await command<SessionSnapshot>("/sessions", { workspaceId: null })).sessionId,
            workspaceId: null,
          }
        : active;
    const workspace = useWorkspace.getState();
    if (source) {
      await updateSources(client, target.id, { action: "add", ids });
      workspace.open(target);
      return;
    }
    const next = [
      ...(workspace.files[target.id] ?? []),
      ...files.map(({ name, text }) => ({
        name: isTextFileName(name) ? name : name + ".txt",
        text,
      })),
    ];
    if (!validTextFiles(next)) throw new Error("limit");
    workspace.attachFiles(target.id, next);
    workspace.open(target);
  };
  const submit = (name?: string, text?: string, create = false, source = false) =>
    run(async () => {
      if (!editor || !limits) return;
      const { action, ids } = editor;
      if (action === "create" && !canImport) return;
      if (action === "attach" && source && !modelsReady) return;
      if (ids.length > limits.documents) throw new Error("selectionLimit");
      if (action === "attach") {
        await attach(ids, create, source);
      } else {
        if (action === "create" && (!text?.trim() || new Blob([text]).size > limits.documentBytes))
          throw new Error("invalid");
        await command(path, { action, ids, id: ids[0], name, text });
        if (action === "rename" || action === "remove")
          await client.invalidateQueries({ queryKey: ["task-sources"] });
        if (action === "create") setQuery("");
      }
      setChecked([]);
      close();
      if (action !== "attach") await reload();
    });
  const addFiles = (files: File[]) => {
    if (!canImport || !limits) return;
    void work.run(async () => {
      setQuery("");
      try {
        for (const file of files) await upload(file, limits.documentBytes);
      } catch (error) {
        if (modelsRequired(error)) throw error;
        throw new Error("format");
      } finally {
        await reload();
      }
    });
  };
  const errorMessage = (error: unknown) => {
    if (!error) return "";
    if (modelsRequired(error)) return modelsReady ? "" : t("library.modelsRequired");
    if (error instanceof Error) {
      if (/Model unavailable/i.test(error.message)) return t("library.model");
      if (["format", "invalid", "limit", "selectionLimit"].includes(error.message)) {
        return t("library." + error.message, {
          maxMiB,
          maxDocuments: limits?.documents,
          maxFiles: MAX_TEXT_FILES,
        });
      }
    }
    return t("library.failed");
  };
  return {
    ...page,
    modelsReady,
    canImport,
    retryIndex,
    format: limits ? t("library.format", { maxMiB }) : "",
    start,
    submit,
    close,
    addFiles,
    editor,
    message: errorMessage(work.error || page.error),
    active,
    busy: work.pending,
  };
};
