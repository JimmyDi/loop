import { useEffect, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { embeddingPollInterval, type LibrarySnapshot } from "../../../shared/knowledge";
import type { SessionSnapshot } from "../../../shared/protocol";
import {
  isTextFileName,
  MAX_TEXT_FILES,
  validTextFiles,
  type PromptFile,
} from "../../../shared/prompt-files";
import { api, command } from "../../lib/api";
import { updateSources } from "../../lib/task-sources";
import { upload } from "./upload";
import { useWorkspace } from "../../state/workspace-store";
import { useAsyncAction } from "../../hooks/useAsyncAction";

export type LibraryAction = "open" | "copy" | "attach" | "remove" | "forget" | "rename" | "create";
export type Editor = { action: LibraryAction; ids: string[]; name?: string; text?: string };
const path = "/knowledge";
const read = (id: string) => command<PromptFile>(path, { action: "open", id });

export const useLibrary = () => {
  const { t } = useTranslation();
  const client = useQueryClient();
  const work = useAsyncAction();
  const [query, setQuery] = useState("");
  const filter = query.trim();
  const [recent, setRecent] = useState(true);
  const [editor, setEditor] = useState<Editor>();
  const [notice, setNotice] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [ascending, setAscending] = useState(false);
  const active = useWorkspace((state) => state.active);
  const list = useQuery({
    queryKey: ["library", filter],
    queryFn: ({ signal }) =>
      api<LibrarySnapshot>(filter ? path + "?" + new URLSearchParams({ q: filter }) : path, {
        signal,
      }),
    placeholderData: keepPreviousData,
    refetchInterval: ({ state }) =>
      state.data?.models?.phase === "installing"
        ? 900
        : embeddingPollInterval(state.data?.documents),
  });
  const limits = list.data?.limits;
  const maxMiB = limits && limits.documentBytes / (1024 * 1024);
  const rows = (list.isPlaceholderData ? [] : (list.data?.documents ?? []))
    .filter((row) => !recent || row.viewed !== null)
    .sort(
      (a, b) =>
        (ascending ? 1 : -1) *
        (recent ? Number(a.viewed) - Number(b.viewed) : a.created - b.created),
    );
  const selected = rows.filter((row) => checked.includes(row.id)).map((row) => row.id);
  const reload = () => client.invalidateQueries({ queryKey: ["library"] });
  const manage = (action: "installModels" | "pauseModels" | "retryIndex", id?: string) =>
    void work.run(async () => {
      await command(path, { action, id });
      await reload();
    });
  const close = () => {
    setEditor(undefined);
    work.clearError();
  };
  const start = (action: LibraryAction, ids: string[], name?: string) => {
    setNotice("");
    work.clearError();
    if (action === "copy")
      return void work.run(async () => {
        const url = new URL(window.location.href);
        url.search = "";
        url.hash = "knowledge=" + ids[0];
        await navigator.clipboard.writeText(url.href);
        setNotice(t("library.copied"));
      });
    if (action === "open")
      return void work.run(async () => {
        const file = await read(ids[0]!);
        setEditor({ action, ids, ...file });
        await reload();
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
    void work.run(async () => {
      if (!editor || !limits) return;
      const { action, ids } = editor;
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
      await reload();
    });
  const addFiles = (files: File[]) =>
    void work.run(async () => {
      setNotice("");
      setQuery("");
      setChecked([]);
      try {
        if (!limits) return;
        for (const file of files) await upload(file, limits.documentBytes);
      } catch {
        throw new Error("format");
      } finally {
        await reload();
      }
    });
  const error = work.error || list.error;
  const message =
    error instanceof Error && /Model unavailable/i.test(error.message)
      ? t("library.model")
      : error instanceof Error &&
          ["format", "invalid", "limit", "selectionLimit"].includes(error.message)
        ? t("library." + error.message, {
            maxMiB,
            maxDocuments: limits?.documents,
            maxFiles: MAX_TEXT_FILES,
          })
        : error
          ? t("library.failed")
          : "";
  return {
    rows,
    models: list.data?.models,
    manage,
    limits,
    format: limits ? t("library.format", { maxMiB }) : "",
    query,
    setQuery,
    recent,
    setRecent,
    ascending,
    setAscending,
    selected,
    setChecked,
    start,
    submit,
    close,
    addFiles,
    editor,
    notice,
    message,
    active,
    busy: work.pending,
    loading: list.isPending || list.isPlaceholderData,
  };
};
