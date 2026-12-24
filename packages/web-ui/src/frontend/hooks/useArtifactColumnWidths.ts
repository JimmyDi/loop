import { useColumnWidths } from "./useColumnWidths";

const libraryColumns = {
  name: { initial: 300, min: 140, max: 720 },
  type: { initial: 112, min: 80, max: 260 },
  date: { initial: 120, min: 96, max: 260 },
  size: { initial: 82, min: 66, max: 220 },
};

const panelColumns = {
  name: { ...libraryColumns.name, initial: 240, min: 96 },
  type: { ...libraryColumns.type, initial: 74, min: 68 },
  date: { ...libraryColumns.date, initial: 84, min: 80 },
  size: { ...libraryColumns.size, initial: 62, min: 56 },
};

export const useArtifactColumnWidths = (layout: "library" | "panel" = "library") => {
  const panel = layout === "panel";
  return useColumnWidths(
    panel ? panelColumns : libraryColumns,
    panel ? "sessionArtifactColumnWidths" : "artifactColumnWidths",
    "artifact",
    panel
      ? {
          version: 1,
          // Earlier versions saved the default panel width even before the first resize.
          restore: (saved) =>
            !saved.version && saved.name === 116 ? { ...saved, name: undefined } : saved,
        }
      : undefined,
  );
};
