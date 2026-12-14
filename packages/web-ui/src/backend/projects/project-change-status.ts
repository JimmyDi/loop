import type { ProjectChange, ProjectChangeLayer } from "../../shared/project-changes";

export const parseProjectStatus = (raw: string, prefix: string): ProjectChange[] => {
  const records = raw.split("\0");
  const changes: ProjectChange[] = [];
  const localPath = (path: string) => (path.startsWith(prefix) ? path.slice(prefix.length) : "");
  for (let index = 0; index < records.length - 1; index++) {
    const record = records[index];
    const [staged, unstaged] = record;
    const path = localPath(record.slice(3));
    const renamed = /[RC]/.test(staged + unstaged);
    const previousPath = renamed ? localPath(records[++index] ?? "") : "";
    const add = (layer: ProjectChangeLayer, status: string) => {
      if (!path && !previousPath) return;
      changes.push({
        path: path || previousPath,
        previousPath: path && previousPath && /[RC]/.test(status) ? previousPath : undefined,
        layer,
        status: !path ? "D" : !previousPath && /[RC]/.test(status) ? "A" : status,
        additions: null,
        deletions: null,
      });
    };
    if (staged === "?" && unstaged === "?") add("untracked", "?");
    else if (/^(DD|AU|UD|UA|DU|AA|UU)$/.test(staged + unstaged)) add("unstaged", "U");
    else {
      if (staged !== " ") add("staged", staged);
      if (unstaged !== " " && path) add("unstaged", unstaged);
    }
  }
  return changes;
};

export const parseProjectNumstat = (raw: string) => {
  const records = raw.split("\0");
  const counts = new Map<string, Pick<ProjectChange, "additions" | "deletions">>();
  for (let index = 0; index < records.length - 1; index++) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(records[index]);
    if (!match) continue;
    const path = match[3] || records[(index += 2)];
    if (!path) continue;
    counts.set(path, {
      additions: match[1] === "-" ? null : Number(match[1]),
      deletions: match[2] === "-" ? null : Number(match[2]),
    });
  }
  return counts;
};
