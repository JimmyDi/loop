import type { DiskSample } from "./details";
import type { History } from "./history";

export type PersistenceRequest =
  | { type: "load"; now: number }
  | { type: "clear" }
  | { type: "sample" }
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

export type PersistenceReply = { ok: true; disk?: DiskSample; restored?: Restored } | { ok: false };
