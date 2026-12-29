import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { McpServerConfig, McpServerView, McpValue } from "../../../shared/mcp";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import { SettingsField } from "../ui/SettingsField";
import { mcpFormConfig } from "./mcp-form-config";
import { McpTrustedReads } from "./McpTrustedReads";
import { McpTransportFields } from "./McpTransportFields";
import { McpSetupStatus } from "./McpSetupStatus";
import "../../i18n/mcp";
import "./McpForm.css";

export const McpForm = ({
  initial,
  existing,
  server,
  save,
  onBack,
  remove,
}: {
  initial: McpServerConfig & Partial<Pick<McpServerView, "toolNames" | "toolDetails">>;
  existing: boolean;
  server?: McpServerView;
  save(value: McpServerConfig): Promise<void>;
  onBack(): void;
  remove(): Promise<void>;
}) => {
  const { t } = useTranslation();
  const [stdio, setStdio] = useState<McpServerConfig & { transport: "stdio" }>(
    initial.transport === "stdio"
      ? initial
      : {
          id: initial.id,
          name: initial.name,
          enabled: initial.enabled,
          transport: "stdio",
          command: "",
          args: [],
          env: [],
          envVars: [],
          cwd: "",
        },
  );
  const [http, setHttp] = useState<McpServerConfig & { transport: "http" }>(
    initial.transport === "http"
      ? initial
      : {
          id: initial.id,
          name: initial.name,
          enabled: initial.enabled,
          transport: "http",
          url: "",
          bearerTokenEnv: "",
          headers: [],
          envHeaders: [],
        },
  );
  const [transport, setTransport] = useState(initial.transport);
  const [name, setName] = useState(initial.name);
  const [timeout, setTimeoutValue] = useState(initial.toolTimeoutSeconds?.toString() ?? "");
  const [reads, setReads] = useState(initial.trustedReadOnlyTools ?? []);
  const [targetChanged, setTargetChanged] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const action = useAsyncAction();
  const checking = Boolean(
    server && ["queued", "connecting", "refreshing"].includes(server.status),
  );
  const value = transport === "stdio" ? stdio : http;
  const originalTarget = !targetChanged && transport === initial.transport;
  const submitValue = mcpFormConfig(value, name, timeout, originalTarget ? reads : []);
  return (
    <form
      className="mcp-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (checking) return;
        void action.run(async () => {
          setSaving(true);
          try {
            await save(submitValue);
          } finally {
            setSaving(false);
          }
          const redactedRows = (rows: McpValue[]) =>
            rows.map((row) => ({ key: row.key, value: "", saved: true }));
          if (submitValue.transport === "stdio")
            setStdio({ ...submitValue, env: redactedRows(submitValue.env) });
          else setHttp({ ...submitValue, headers: redactedRows(submitValue.headers) });
        });
      }}
    >
      <div className="mcp-form-heading">
        <ActionButton className="ghost" disabled={action.pending} onClick={onBack}>
          ← {t("mcp.back")}
        </ActionButton>
        <h3>{t(existing ? "mcp.edit" : "mcp.addServer")}</h3>
      </div>
      <div className="mcp-form-body" aria-busy={saving || checking}>
        <fieldset disabled={action.pending || checking}>
          <div className="mcp-connection-card">
            <SettingsField
              label={t("mcp.name")}
              required
              maxLength={100}
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <div className="mcp-connection-type">
              <span>{t("mcp.transport")}</span>
              <div className="mcp-transport-toggle" role="group" aria-label={t("mcp.transport")}>
                <ActionButton
                  aria-pressed={transport === "stdio"}
                  onClick={() => setTransport("stdio")}
                >
                  STDIO
                </ActionButton>
                <ActionButton
                  aria-pressed={transport === "http"}
                  onClick={() => setTransport("http")}
                >
                  Streamable HTTP
                </ActionButton>
              </div>
            </div>
          </div>
          <McpTransportFields
            value={value}
            onChange={(config) => {
              setTargetChanged(true);
              if (config.transport === "stdio") setStdio(config);
              else setHttp(config);
            }}
          />
          <SettingsField
            label={t("mcp.toolTimeout")}
            hint={t("mcp.toolTimeoutHint")}
            type="number"
            min={1}
            max={1860}
            step={1}
            placeholder="60"
            value={timeout}
            onChange={(event) => setTimeoutValue(event.target.value)}
          />
          {originalTarget && (
            <McpTrustedReads
              names={initial.toolNames ?? []}
              details={initial.toolDetails}
              selected={reads}
              onChange={setReads}
            />
          )}
          <p className="mcp-storage-hint">{t("mcp.storage")}</p>
          <ErrorNotice error={action.error} />
          {server && !saving && !checking && <McpSetupStatus server={server} />}
          {deleting && (
            <div className="mcp-delete-confirm">
              <p>{t("mcp.deleteConfirm", { name: initial.name })}</p>
              <ActionButton onClick={() => void action.run(remove)}>{t("delete")}</ActionButton>
              <ActionButton onClick={() => setDeleting(false)}>{t("cancel")}</ActionButton>
            </div>
          )}
          <div className="mcp-form-actions">
            {existing && (
              <ActionButton className="ghost" onClick={() => setDeleting(true)}>
                {t("delete")}
              </ActionButton>
            )}
            <ActionButton className="primary" type="submit" disabled={action.pending || checking}>
              {t(action.pending ? "saving" : checking ? "mcp.checking" : "save")}
            </ActionButton>
          </div>
        </fieldset>
        {(saving || checking) && (
          <div className="mcp-form-overlay">
            <McpSetupStatus server={server} saving={saving} />
          </div>
        )}
      </div>
    </form>
  );
};
