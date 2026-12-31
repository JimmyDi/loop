import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  embeddingPollInterval,
  knowledgeModelsReady,
  type LibraryIndexStatus,
} from "../../../shared/knowledge";
import type { Project } from "../../../shared/protocol";
import type { PromptFile } from "../../../shared/prompt-files";
import { openNewTask } from "../../lib/create-project-draft";
import { useIndexDiagnostics } from "./useIndexDiagnostics";
import { ApiError, command } from "../../lib/api";
import { updateSources } from "../../lib/task-sources";
import { uploadFiles, type UploadBatch } from "./upload";
import { useLibraryPage } from "./useLibraryPage";
import { useAsyncAction } from "../../hooks/useAsyncAction";

type LibraryAction = "open" | "copy" | "remove" | "rename" | "create";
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
  const [batch, setBatch] = useState<UploadBatch>();
  const canAdd = modelsReady && !!limits && !work.pending && !batch;
  const [editor, setEditor] = useState<Editor>();
  const previewId = editor?.action === "open" ? editor.ids[0] : undefined;
  const statuses = new Map(page.rows.map((row) => [row.id, row.ready]));
  const offPage = previewId && !statuses.has(previewId) ? previewId : undefined;
  const preview = useQuery({
    queryKey: ["library", "preview-status", offPage],
    enabled: !!offPage && modelsReady,
    queryFn: () => command<LibraryIndexStatus[]>(path, { action: "indexStatus", ids: [offPage] }),
    refetchInterval: ({ state }) => embeddingPollInterval(state.data),
    gcTime: 0,
  });
  if (offPage && !preview.isError && preview.data?.[0]?.id === offPage)
    statuses.set(offPage, preview.data[0].ready);
  const canAddToTask = (ids: string[]) =>
    canAdd && !page.loading && ids.length > 0 && ids.every((id) => statuses.get(id));
  const maxMiB = limits && limits.documentBytes / (1024 * 1024);
  const maxGiB = limits && limits.uploadBytes / 1024 ** 3;
  const reload = () => client.invalidateQueries({ queryKey: ["library"] });
  const run = (operation: () => Promise<void>) =>
    void work.run(async () => {
      try {
        await operation();
      } catch (error) {
        if (
          modelsRequired(error) ||
          (error instanceof ApiError && error.code === "knowledge_not_ready")
        )
          await reload();
        throw error;
      }
    });
  const retryIndex = (id: string) =>
    run(async () => {
      await restart(id);
      await reload();
    });
  const { remember, restart } = useIndexDiagnostics(
    work.pending ? undefined : page.indexStatuses,
    batch,
    setBatch,
    retryIndex,
  );
  const close = () => {
    setEditor(undefined);
    work.clearError();
  };
  const start = (action: LibraryAction, ids: string[], name?: string) => {
    if (action === "create" && !canAdd) return;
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
  const addToNewTask = (ids: string[]) => {
    if (!limits || !canAddToTask(ids)) return;
    run(async () => {
      if (ids.length > limits.documents) throw new Error("selectionLimit");
      const projects = client.getQueryData<Project[]>(["projects"]) ?? [];
      await openNewTask(projects, (id) => updateSources(client, id, { action: "add", ids }));
    });
  };
  const submit = (name?: string, text?: string) =>
    run(async () => {
      if (!editor || !limits) return;
      const { action, ids } = editor;
      if (action === "create" && !canAdd) return;
      if (ids.length > limits.documents) throw new Error("selectionLimit");
      if (action === "create" && (!text?.trim() || new Blob([text]).size > limits.documentBytes))
        throw new Error("invalid");
      await command(path, { action, ids, id: ids[0], name, text });
      if (action === "rename" || action === "remove")
        await client.invalidateQueries({ queryKey: ["task-sources"] });
      if (action === "create") setQuery("");
      setChecked([]);
      close();
      await reload();
    });
  const addFiles = (files: File[], retry = false) => {
    if ((!canAdd && !retry) || !limits) return;
    void work.run(async () => {
      setQuery("");
      try {
        await uploadFiles(files, limits.uploadBytes, setBatch, remember);
      } finally {
        await reload();
      }
    });
  };
  const errorMessage = (error: unknown) => {
    if (!error) return "";
    if (error instanceof Error && error.message === "expired") return t("diag.unavailable");
    if (error instanceof ApiError && error.code === "knowledge_ocr_required")
      return t("library.ocrRequired");
    if (error instanceof ApiError && error.code === "knowledge_ocr_failed")
      return t("library.ocrFailed");
    if (modelsRequired(error)) return t("library.modelsRequired");
    if (error instanceof ApiError && error.code === "knowledge_not_ready")
      return t("library.notReady");
    if (error instanceof Error) {
      if (/Model unavailable/i.test(error.message)) return t("library.model");
      if (["format", "invalid", "selectionLimit", "noText", "textLimit"].includes(error.message)) {
        return t("library." + error.message, {
          maxMiB,
          maxGiB,
          maxDocuments: limits?.documents,
        });
      }
    }
    return t("library.failed");
  };
  return {
    ...page,
    modelsReady,
    canAdd,
    canAddToTask,
    format: limits ? t("library.format", { maxMiB, maxGiB }) : "",
    start,
    submit,
    close,
    addFiles,
    editor,
    message: errorMessage(work.error || page.error),
    addToNewTask,
    batch,
    describe: errorMessage,
    retryFile: (file: File) => addFiles([file], true),
    dismissBatch: () => setBatch(undefined),
    busy: work.pending,
  };
};
