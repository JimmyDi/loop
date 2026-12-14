import { useState } from "react";

import { MAX_ARTIFACT_REFS } from "../../shared/artifacts";
import type { ArtifactRef, SessionArtifactEntry } from "../../shared/artifacts";

export const usePanelArtifactSelection = (
  sessionId: string | undefined,
  artifacts: SessionArtifactEntry[] | undefined,
) => {
  const [selection, setSelection] = useState<{ sessionId?: string; ids: string[] }>({
    sessionId,
    ids: [],
  });
  if (selection.sessionId !== sessionId) setSelection({ sessionId, ids: [] });
  const selected = (artifacts ?? []).flatMap(({ sessionId: sid, artifactId, name }) =>
    selection.ids.includes(artifactId) ? [{ sessionId: sid, artifactId, name }] : [],
  );
  const atLimit = selected.length >= MAX_ARTIFACT_REFS;
  const select = ({ artifactId }: ArtifactRef) => {
    const ids = selected.map((item) => item.artifactId);
    if (ids.includes(artifactId))
      setSelection({ sessionId, ids: ids.filter((id) => id !== artifactId) });
    else if (!atLimit) setSelection({ sessionId, ids: [...ids, artifactId] });
  };
  return { selection, selected, atLimit, select };
};
