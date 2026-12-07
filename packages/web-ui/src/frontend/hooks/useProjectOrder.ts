import { useMemo, useState } from "react";

import type { Project } from "../../shared/protocol";
import { readPreference, writePreference } from "../lib/preferences";

const emptyProjects: readonly Project[] = [];

export const useProjectOrder = (projects: readonly Project[] = emptyProjects) => {
  const [savedIds, setSavedIds] = useState(() => {
    const saved = readPreference<unknown>("projectOrder", []);
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [];
  });
  const ordered = useMemo(() => {
    const remaining = new Map(projects.map((project) => [project.id, project]));
    const result: Project[] = [];
    for (const id of savedIds) {
      const project = remaining.get(id);
      if (!project) continue;
      result.push(project);
      remaining.delete(id);
    }
    result.push(...remaining.values());
    return result;
  }, [projects, savedIds]);

  const move = (id: string, targetId: string) => {
    const ids = ordered.map((project) => project.id);
    const source = ids.indexOf(id);
    const target = ids.indexOf(targetId);
    if (source < 0 || target < 0 || source === target) return;
    ids.splice(source, 1);
    ids.splice(target, 0, id);
    setSavedIds(ids);
    writePreference("projectOrder", ids);
  };

  return { ordered, move };
};
