import { useTranslation } from "react-i18next";

import type { McpToolDetails } from "../../../shared/mcp";
import "../../i18n/mcp";
import "./McpTrustedReads.css";

export const McpTrustedReads = ({
  names,
  details,
  selected,
  onChange,
}: {
  names: string[];
  details?: McpToolDetails[];
  selected: string[];
  onChange(value: string[]): void;
}) => {
  const { t } = useTranslation();
  const writes = new Set(details?.filter((tool) => tool.declaresWrite).map((tool) => tool.name));
  const tools = [...new Set([...names, ...selected])];
  if (!tools.length) return null;
  return (
    <details className="mcp-trusted-reads">
      <summary>{t("mcp.trustedReads")}</summary>
      <p>{t("mcp.trustedReadsHint")}</p>
      <div>
        {tools.map((name) => (
          <label key={name}>
            <input
              type="checkbox"
              disabled={writes.has(name) && !selected.includes(name)}
              checked={selected.includes(name)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...selected, name]
                    : selected.filter((item) => item !== name),
                )
              }
            />
            <bdi>{name}</bdi>
            {writes.has(name) && <small>{t("mcp.declaresWrite")}</small>}
          </label>
        ))}
      </div>
    </details>
  );
};
