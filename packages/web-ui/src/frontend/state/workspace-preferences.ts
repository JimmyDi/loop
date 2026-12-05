import { readPreference } from "../lib/preferences";

export const readActiveSession = () => {
  const savedActive = readPreference<unknown>("activeSession", undefined);
  return savedActive &&
    typeof savedActive === "object" &&
    "id" in savedActive &&
    typeof savedActive.id === "string" &&
    savedActive.id &&
    "workspaceId" in savedActive &&
    (savedActive.workspaceId === null ||
      (typeof savedActive.workspaceId === "string" && savedActive.workspaceId))
    ? { id: savedActive.id, workspaceId: savedActive.workspaceId }
    : undefined;
};

export const readDrafts = () => {
  const savedDrafts = readPreference<Record<string, unknown>>("drafts", {});
  return Object.fromEntries(
    Object.entries(savedDrafts ?? {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
};
