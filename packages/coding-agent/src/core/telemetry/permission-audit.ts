import type { ApprovalEvent, ApprovalOperation, ApprovalResult } from "../approvals/types";
import { isPermissionPreset } from "../permissions/types";
import type { PermissionPreset } from "../permissions/types";

// Only the operation discriminator comes from caller-controlled approval input.
const operationKind = (kind: unknown): ApprovalOperation["kind"] | "other" => {
  switch (kind) {
    case "file-write":
    case "shell-unrestricted":
    case "browser-use":
    case "mcp-tool":
      return kind;
    default:
      return "other";
  }
};

export const approvalStarted = ({
  request,
  interactive,
}: Extract<ApprovalEvent, { type: "approval_requested" }>) => ({
  kind: operationKind(request.operation?.kind),
  policy: request.policy,
  interactive: interactive !== false,
});

export const approvalCompleted = ({ outcome, source }: ApprovalResult) => ({ outcome, source });

export const permissionChange = (
  previous: PermissionPreset | undefined,
  preset: PermissionPreset,
) => ({
  previous,
  preset: isPermissionPreset(preset) ? preset : undefined,
});
