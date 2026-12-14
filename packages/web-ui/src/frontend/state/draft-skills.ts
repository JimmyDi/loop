import { readPreference } from "../lib/preferences";

export type DraftSkill = { id: string; name: string; offset?: number };

export const insertDraftSkill = (
  text: string,
  selected: DraftSkill[],
  skill: DraftSkill,
  start: number,
  end: number,
) => {
  if (start < 0 || end > text.length || !/^\$[a-z0-9-]*$/i.test(text.slice(start, end))) return;
  const remaining = selected.filter((row) => row.id !== skill.id);
  if (remaining.length >= 8) return;
  return {
    text: text.slice(0, start) + text.slice(end),
    skills: [
      ...remaining.map((row) =>
        row.offset !== undefined && row.offset >= start
          ? { ...row, offset: Math.max(start, row.offset - (end - start)) }
          : row,
      ),
      { ...skill, offset: start },
    ],
  };
};

export const shiftDraftSkills = (skills: DraftSkill[], following: string[], delta: number) =>
  skills.map((skill) =>
    following.includes(skill.id)
      ? { ...skill, offset: Math.max(0, (skill.offset ?? 0) + delta) }
      : skill,
  );

export const readDraftSkills = () =>
  Object.fromEntries(
    Object.entries(readPreference<Record<string, unknown>>("draftSkills", {}) ?? {}).filter(
      (entry): entry is [string, DraftSkill[]] =>
        Array.isArray(entry[1]) &&
        entry[1].length <= 8 &&
        entry[1].every(
          (row) =>
            row &&
            typeof row.name === "string" &&
            typeof row.id === "string" &&
            (row.offset === undefined || (Number.isSafeInteger(row.offset) && row.offset >= 0)) &&
            /^[a-f0-9]{24}$/.test(row.id),
        ),
    ),
  );
