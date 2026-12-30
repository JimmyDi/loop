import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { PairingStatus } from "../../../shared/remote-devices";
import { ApiError, remoteApi } from "../../lib/api";
import { remotePollIntervalMs } from "../../lib/remote-session";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { ActionButton } from "../ui/ActionButton";
import { acceptPairingUrl, clearPairingInvitation } from "../../remote/pairing-invitation";
import "./RemotePairing.css";

export const RemotePairing = ({
  token: initialToken,
  onApproved,
}: {
  token: string;
  onApproved(): void;
}) => {
  const { t } = useTranslation();
  const [token, setToken] = useState(initialToken);
  const [invalid, setInvalid] = useState(false);
  const [name, setName] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [confirmation, setConfirmation] = useState<string>();
  const action = useAsyncAction();
  const query = useQuery({
    queryKey: ["remote-pairing", token],
    gcTime: 0,
    queryFn: ({ signal }) => remoteApi.request<PairingStatus>("/remote-pairing", { signal }),
    enabled: submitted || !token,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.state === "pending" ? remotePollIntervalMs : false,
  });
  useEffect(() => {
    if (query.data?.state === "approved") onApproved();
  }, [query.data?.state, onApproved]);
  const state = submitted || !token ? query.data?.state : undefined;
  const waiting = state === "pending" || (submitted && !state);
  const expired = action.error instanceof ApiError && action.error.code === "pairing_expired";
  useEffect(() => {
    if (expired) clearPairingInvitation(token);
  }, [expired, token]);
  const status = expired
    ? "expired"
    : state === "rejected" || state === "expired" || state === "unpaired"
      ? state
      : !token && !state && !query.error
        ? "checking"
        : undefined;
  return (
    <main className="remote-pairing">
      <div className="remote-pairing-card">
        <h1>{t("pairing.title")}</h1>

        {waiting ? (
          <div role="status">
            <p>{t("pairing.waiting")}</p>
            <strong className="remote-pairing-code">
              {query.data?.confirmation ?? confirmation}
            </strong>
            <p>{t("pairing.compare")}</p>
          </div>
        ) : status ? (
          <>
            <p role="status">{t("pairing." + status)}</p>
            {status !== "checking" && (
              <form
                autoComplete="off"
                onSubmit={(event) => {
                  event.preventDefault();
                  const next = acceptPairingUrl(event.currentTarget.querySelector("input")!.value);
                  setInvalid(!next);
                  if (!next) return;
                  action.clearError();
                  setSubmitted(false);
                  setConfirmation(undefined);
                  setToken(next);
                }}
              >
                <p>{t("pairing.pasteUrl")}</p>
                <label>
                  {t("pairing.url")}
                  <input type="password" required maxLength={2048} autoComplete="off" />
                </label>
                {invalid && <p role="alert">{t("pairing.invalidUrl")}</p>}
                <ActionButton type="submit">{t("pairing.useUrl")}</ActionButton>
              </form>
            )}
          </>
        ) : (
          token &&
          state !== "approved" && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void action.run(async () => {
                  const result = await remoteApi.command<PairingStatus>("/remote-pairing", {
                    token,
                    name: name.trim(),
                  });
                  setConfirmation(result.confirmation);
                  clearPairingInvitation(token);
                  setSubmitted(true);
                  await query.refetch();
                });
              }}
            >
              <p>{t("pairing.guidance")}</p>
              <label>
                {t("pairing.deviceName")}
                <input
                  value={name}
                  maxLength={80}
                  required
                  autoComplete="off"
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <ActionButton type="submit" disabled={action.pending || !name.trim()}>
                {t("pairing.request")}
              </ActionButton>
            </form>
          )
        )}
        {!expired && !!(action.error || query.error) && (
          <p role="alert">{t("pairing.requestFailed")}</p>
        )}
      </div>
    </main>
  );
};
