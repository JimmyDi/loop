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
        return (
          <div className={"artifact-column artifact-column-" + column} key={column}>
            <span>{label}</span>
            <div
              className="artifact-column-resizer"
              {...sizing.handle(column)}
              aria-label={t("artifacts.resizeColumn", { column: label })}
            />
          </div>
        );
      })}
    </div>
  );
};
