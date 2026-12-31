import type { DatabaseSync, SQLOutputValue } from "node:sqlite";

import type { KnowledgeModel } from "./inference";
import { indexStatus } from "./library-sources";
import { knowledgeLimits } from "./limits";

export type LibraryPageOptions = {
  search?: string;
  ascending?: boolean;
  cursor?: string;
  limit?: number;
  excludeFailed?: boolean;
};

const parseCursor = (cursor: string) => {
  if (!/^[0-9]+:[1-9][0-9]*$/.test(cursor)) throw new Error("invalid_cursor");
  const values = cursor.split(":").map(Number);
  if (!values.every(Number.isSafeInteger)) throw new Error("invalid_cursor");
  return values;
};

const indexed = "FROM library l LEFT JOIN indexes i ON i.document=l.id";

export const libraryQueries = (db: DatabaseSync, file: string, model?: KnowledgeModel) => {
  const status = (row: Record<string, SQLOutputValue>) => {
    const id = String(row.id);
    return { id, ...indexStatus(db, file, id, model, { stored: row }) };
  };

  const read = ({ search = "", ascending, cursor, limit, excludeFailed }: LibraryPageOptions) => {
    const query = search.trim().slice(0, knowledgeLimits.nameCharacters);
    const order = ascending ? "ASC" : "DESC";
    if (
      limit !== undefined &&
      (!Number.isInteger(limit) || limit < 1 || limit > knowledgeLimits.documents)
    )
      throw new Error("invalid_limit");
    let filter = query ? "instr(lower(l.name),lower(?))>0" : "1";
    const args = query ? [query] : [];
    if (excludeFailed) {
      // A replacement model starts a new index when the row is read.
      filter += model ? " AND (i.failed IS NOT 1 OR i.model IS NOT ?)" : " AND i.failed IS NOT 1";
      if (model) args.push(model.id);
    }
    const countFrom = excludeFailed ? indexed : "FROM library l";
    // The created index also orders equal timestamps by SQLite rowid.
    const anchor = cursor === undefined ? [] : parseCursor(cursor);
    const seek = anchor.length
      ? " AND (l.created,l.rowid) " + (ascending ? ">" : "<") + " (?,?)"
      : "";
    const rows = db
      .prepare(
        `SELECT l.id,l.name,l.size,l.created,l.rowid,i.* ${indexed}
         WHERE ${filter}${seek}
         ORDER BY l.created ${order},l.rowid ${order} LIMIT ?`,
      )
      .all(...args, ...anchor, limit === undefined ? -1 : limit + 1);
    const more = limit !== undefined && rows.length > limit;
    if (more) rows.pop();
    const last = rows.at(-1);
    const total =
      more || anchor.length
        ? Number(
            db.prepare("SELECT count(*) AS n " + countFrom + " WHERE " + filter).get(...args)!.n,
          )
        : rows.length;
    return {
      documents: rows.map((row) => ({
        ...status(row),
        name: String(row.name),
        size: Number(row.size),
        created: Number(row.created),
      })),
      total,
      pageSize: limit ?? rows.length,
      nextCursor: more && last ? String(last.created) + ":" + last.rowid : undefined,
    };
  };

  const statuses = (ids: string[]) => {
    if (!ids.length || ids.length > knowledgeLimits.documents) throw new Error("Invalid selection");
    const keys = ids.map(() => "?").join(",");
    return db
      .prepare("SELECT l.id,i.* " + indexed + " WHERE l.id IN (" + keys + ")")
      .all(...ids)
      .map(status);
  };

  return { read, statuses };
};
