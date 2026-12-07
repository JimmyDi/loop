import { useTranslation } from "react-i18next";

import type { useArtifactColumnWidths } from "../../hooks/useArtifactColumnWidths";
import "./ArtifactColumns.css";

const columns = ["name", "type", "date", "size"] as const;

export const ArtifactColumns = ({
  sizing,
}: {
  sizing: ReturnType<typeof useArtifactColumnWidths>;
}) => {
  const { t } = useTranslation();
  return (
    <div className="artifact-columns">
      {columns.map((column) => {
        const label = t("artifacts." + column);
        const { min, max } = sizing.limits[column];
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
              aria-valuenow={sizing.widths[column]}
              onPointerDown={(event) => sizing.start(column, event)}
              onPointerMove={(event) => sizing.move(column, event)}
              onKeyDown={(event) => {
                const next = {
                  ArrowLeft: sizing.widths[column] - 10,
                  ArrowRight: sizing.widths[column] + 10,
                  Home: min,
                  End: max,
                };
                if (!Object.hasOwn(next, event.key)) return;
                event.preventDefault();
                sizing.resize(column, next[event.key as keyof typeof next]);
              }}
            />
          </div>
        );
      })}
    </div>
  );
};
