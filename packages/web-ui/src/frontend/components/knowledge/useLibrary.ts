import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { LibraryDocument } from "../../../shared/knowledge";
import type { SessionSnapshot } from "../../../shared/protocol";
import {
  isTextFileName,
  MAX_TEXT_FILES,
  validTextFiles,
  type PromptFile,
} from "../../../shared/prompt-files";
import { api, command } from "../../lib/api";
import { readTextFile } from "../../lib/read-text-file";
import { useWorkspace } from "../../state/workspace-store";
import { useAsyncAction } from "../../hooks/useAsyncAction";

export type LibraryAction = "open" | "copy" | "attach" | "remove" | "forget" | "rename" | "create";
export type Editor = { action: LibraryAction; ids: string[]; name?: string; text?: string };
const path = "/knowledge";
const read = (id: string) => command<PromptFile>(path, { action: "open", id });

const upload = async (file: File) => {
  if (file.size > 4194304) throw new Error("format");
  if (file.name.toLowerCase().endsWith(".docx")) {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]!);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    return command(path, { action: "word", name: file.name, data });
  }
  return command(path, { action: "create", ...(await readTextFile(file)) });
};

export const useLibrary = () => {
  const { t } = useTranslation();
  const client = useQueryClient();
  const work = useAsyncAction();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [recent, setRecent] = useState(true);
  const [editor, setEditor] = useState<Editor>();
  const [notice, setNotice] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [ascending, setAscending] = useState(false);
  const active = useWorkspace((state) => state.active);
  useEffect(() => {
    const timer = setTimeout(() => setFilter(query.trim()), 180);
    return () => clearTimeout(timer);
  }, [query]);
  const list = useQuery({
    queryKey: ["library", filter],
    queryFn: () => api<LibraryDocument[]>(path + "?q=" + encodeURIComponent(filter)),
  });
  const rows = (list.data ?? [])
    .filter((row) => !recent || row.viewed !== null)
    .sort(
      (a, b) =>
        (ascending ? 1 : -1) *
        (recent ? Number(a.viewed) - Number(b.viewed) : a.created - b.created),
    );
  const selected = rows.filter((row) => checked.includes(row.id)).map((row) => row.id);
  const reload = () => client.invalidateQueries({ queryKey: ["library"] });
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
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search,
      );
      start("open", [id]);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  const attach = async (ids: string[], create: boolean) => {
    const files = await Promise.all(ids.map(read));
    const target =
      create || !active
        ? {
            id: (await command<SessionSnapshot>("/sessions", { workspaceId: null })).sessionId,
            workspaceId: null,
          }
        : active;
    const workspace = useWorkspace.getState();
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
  const submit = (name?: string, text?: string, create = false) =>
    void work.run(async () => {
      if (!editor) return;
      const { action, ids } = editor;
      if (action === "attach") {
        if (ids.length > MAX_TEXT_FILES) throw new Error("limit");
        await attach(ids, create);
      } else {
        if (action === "create" && (!text?.trim() || new Blob([text]).size > 4194304))
          throw new Error("invalid");
        await command(path, { action, ids, id: ids[0], name, text });
        if (action === "create") {
          setQuery("");
          setFilter("");
        }
      }
      setChecked([]);
      close();
      await reload();
    });
  const addFiles = (files: File[]) =>
    void work.run(async () => {
      setNotice("");
      setQuery("");
      setFilter("");
      setChecked([]);
      try {
        for (const file of files) await upload(file);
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
      : error instanceof Error && ["format", "invalid", "limit"].includes(error.message)
        ? t("library." + error.message)
        : error
          ? t("library.failed")
          : "";
  return {
    rows,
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
    loading: list.isPending,
  };
};
