import type { History } from "./history";

export type PersistenceRequest =
  | { type: "load"; now: number }
  | { type: "clear" }
  | {
      type: "append" | "replace";
      failures: ReturnType<History["failures"]>;
      checkpoints: ReturnType<History["checkpoints"]>;
    };

export type Restored = {
  history: Pick<History, "entries" | "owners">;
  lines: number;
  compact: boolean;
};

export type PersistenceReply = { ok: true; restored?: Restored } | { ok: false };
