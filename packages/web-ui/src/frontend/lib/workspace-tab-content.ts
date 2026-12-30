import type { z } from "zod";

import type { ArtifactRef } from "../../shared/artifacts";
import type { mapViewProps } from "../../shared/openui-scenarios";

export type RouteMapData = z.infer<typeof mapViewProps>;

export type WorkspaceTabContent =
  | { kind: "launcher" }
  | { kind: "project-files" }
  | {
      kind: "linked-file";
      path: string;
      link?: string;
      project?: true;
      knowledge?: boolean;
      pdfRange?: { first: number; last: number };
      evidence?: { line: number; endLine: number; pdfRange?: { first: number; last: number } }[];
      line?: number;
      endLine?: number;
      jump?: string;
      error?: unknown;
    }
  | { kind: "terminal" }
  | { kind: "project-changes" }
  | { kind: "plan"; planId: string }
  | { kind: "browser"; url: string }
  | { kind: "sandbox-desktop" }
  | { kind: "session-artifacts" }
  | { kind: "artifact"; ref: ArtifactRef }
  | { kind: "map"; map: RouteMapData };
