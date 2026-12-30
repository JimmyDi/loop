import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { load as loadVectorExtension } from "sqlite-vec";

export const libraryFile = (agentDir: string) => join(agentDir, "knowledge", "library.db");

export const originalPdf = (agentDir: string, id: string) => {
  if (!/^[a-f0-9-]+$/i.test(id)) throw new Error("Invalid document ID");
  return join(agentDir, "knowledge", "documents", id + ".pdf");
};

export const transaction = <T>(db: DatabaseSync, work: () => T) => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
};

const initialize = (db: DatabaseSync) => {
  db.exec("PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON");
  if (
    db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='document_structure'").get()
  )
    return;
  transaction(db, () => {
    db.exec(
      "CREATE TABLE IF NOT EXISTS library (id TEXT PRIMARY KEY, name TEXT, body TEXT, size INTEGER, created INTEGER, unit TEXT NOT NULL);" +
        "CREATE TABLE IF NOT EXISTS document_structure(document TEXT PRIMARY KEY REFERENCES library(id) ON DELETE CASCADE,lines INTEGER NOT NULL,structure TEXT NOT NULL);" +
        "CREATE INDEX IF NOT EXISTS library_created ON library(created);" +
        "CREATE TABLE IF NOT EXISTS library_sources(session TEXT NOT NULL, document TEXT REFERENCES library(id) ON DELETE CASCADE, PRIMARY KEY(session,document));" +
        "CREATE INDEX IF NOT EXISTS source_document ON library_sources(document);" +
        "CREATE TABLE IF NOT EXISTS passages(id TEXT PRIMARY KEY,document TEXT REFERENCES library(id) ON DELETE CASCADE,line INTEGER,last INTEGER,body TEXT,vector BLOB);" +
        "CREATE INDEX IF NOT EXISTS passage_document ON passages(document);" +
        "CREATE INDEX IF NOT EXISTS pending_vectors ON passages(document) WHERE vector IS NULL;" +
        "CREATE TABLE IF NOT EXISTS indexes(document TEXT PRIMARY KEY REFERENCES library(id) ON DELETE CASCADE,model TEXT,generation TEXT,done INTEGER,total INTEGER,failed INTEGER);",
    );
  });
};

export const withLibrary = <T>(
  file: string,
  work: (db: DatabaseSync) => T,
  { vectorSearch = false } = {},
) => {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file, { allowExtension: vectorSearch });
  try {
    if (vectorSearch) {
      loadVectorExtension(db);
      db.enableLoadExtension(false);
    }
    initialize(db);
    return work(db);
  } finally {
    db.close();
  }
};
