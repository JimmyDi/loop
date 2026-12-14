import { useEffect } from "react";

import { useWorkspace } from "../state/workspace-store";

export const useWorkspaceMessageJump = (sessionId: string, select: (index: number) => void) => {
  const jump = useWorkspace((state) => state.messageJump);
  useEffect(() => {
    if (!jump || jump.id !== sessionId || useWorkspace.getState().messageJump !== jump) return;
    useWorkspace.setState({ messageJump: undefined });
    select(jump.index);
  }, [jump, select, sessionId]);
};
