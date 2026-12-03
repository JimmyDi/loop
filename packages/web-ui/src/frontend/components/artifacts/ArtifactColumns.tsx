import { useTranslation } from "react-i18next";

import { artifactColumns } from "../../hooks/useArtifactColumnWidths";
import type { useArtifactColumnWidths } from "../../hooks/useArtifactColumnWidths";
import "./ArtifactColumns.css";

const columns = ["name", "type", "date", "size"] as const;

export const ArtifactColumns = ({
  widths,
  resize,
  start,
  move,
}: ReturnType<typeof useArtifactColumnWidths>) => {
  const { t } = useTranslation();
  return (
    <div className="artifact-columns">
      {columns.map((column) => {
        const label = t("artifacts." + column);
        const { min, max } = artifactColumns[column];
        return (
          <div className={"artifact-column artifact-column-" + column} key={column}>
            <span>{label}</span>
            <div
              className="artifact-column-resizer"
              role="separator"
              tabIndex={0}
              aria-label={t("artifacts.resizeColumn", { column: label })}
              aria-orientation="vertical"
              aria-valuemin={min}
              aria-valuemax={max}
              aria-valuenow={widths[column]}
              onPointerDown={(event) => start(column, event)}
              onPointerMove={(event) => move(column, event)}
              onKeyDown={(event) => {
                const next = {
                  ArrowLeft: widths[column] - 10,
                  ArrowRight: widths[column] + 10,
                  Home: min,
                  End: max,
                };
                if (!Object.hasOwn(next, event.key)) return;
                event.preventDefault();
                resize(column, next[event.key as keyof typeof next]);
              }}
            />
          </div>
        );
      })}
    </div>
  );
};
