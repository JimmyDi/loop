export type ProjectFileEntry = { name: string; kind: "directory" | "file" };

export type ProjectDirectory = { entries: ProjectFileEntry[]; offset: number; truncated: boolean };

export type ProjectFileSearch = { paths: string[]; total: number; truncated: boolean };

export type ProjectFilePreview =
  | { kind: "text"; text: string; nextOffset?: number }
  | { kind: "image" | "audio" | "video" }
  | { kind: "unsupported" | "too-large" };
