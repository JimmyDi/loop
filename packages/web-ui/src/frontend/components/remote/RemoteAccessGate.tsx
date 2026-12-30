import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { RemoteSession } from "../../../shared/remote-devices";
import { ApiError, remoteApi } from "../../lib/api";
import { isRemoteClient, setRemoteCsrf, takeBootstrapSession } from "../../lib/remote-session";
import { useSessions } from "../../state/session-store";
import { RemotePairing } from "./RemotePairing";
import {
  capturePairingInvitation,
  clearPairingInvitation,
  watchPairingInvitation,
} from "../../remote/pairing-invitation";
import "./RemoteAccessGate.css";

export const RemoteAccessGate = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation();
  const remote = isRemoteClient();
  const [bootstrap] = useState(() => (remote ? takeBootstrapSession() : undefined));
  const client = useQueryClient();
  const [token, setToken] = useState(() => {
    if (!remote) return "";
    return capturePairingInvitation();
  });
  const query = useQuery({
    queryKey: ["remote-session"],
    enabled: remote,
    queryFn: ({ signal }) => remoteApi.request<RemoteSession>("/remote-session", { signal }),
    retry: false,
    refetchInterval: 15_000,
    initialData: bootstrap?.session,
    initialDataUpdatedAt: bootstrap?.checkedAt,
    staleTime: bootstrap ? 15_000 : 0,
  });
  const refresh = useCallback(() => {
    void query.refetch();
  }, [query.refetch]);
  const session = query.data;
  const denied = query.error instanceof ApiError && [401, 403].includes(query.error.status);
  const authorized = !denied && session?.mode === "remote" && session.authorized;
  useEffect(() => {
    if (remote && !authorized) return watchPairingInvitation(setToken);
  }, [remote, authorized]);
  if (authorized) setRemoteCsrf(session.csrf);
  else if (remote) setRemoteCsrf();
  useEffect(() => {
    if (!remote) return;
    const check = () => void client.invalidateQueries({ queryKey: ["remote-session"] });
    window.addEventListener("loop-remote-check", check);
    return () => window.removeEventListener("loop-remote-check", check);
  }, [client, remote]);
  useEffect(() => {
    if (authorized) {
      setToken("");
      clearPairingInvitation();
    }
    if (!remote || authorized || query.isPending) return;
    void client.cancelQueries({
      predicate: (item) => !["remote-session", "remote-pairing"].includes(String(item.queryKey[0])),
    });
    useSessions.setState({ views: {} });
    client.removeQueries({
      predicate: (item) => !["remote-session", "remote-pairing"].includes(String(item.queryKey[0])),
    });
  }, [client, remote, authorized, query.isPending]);
  if (!remote) return children;
  if (query.isPending)
    return (
      <main className="remote-access-gate" role="status">
        {t("pairing.checking")}
      </main>
    );
  if (query.isError && !authorized)
    return (
      <main className="remote-access-gate">
        <p role="alert">{t("pairing.unavailable")}</p>
        <button type="button" onClick={() => void query.refetch()}>
          {t("retry")}
        </button>
      </main>
    );
  if (!authorized) return <RemotePairing key={token} token={token} onApproved={refresh} />;
  return (
    <>
      {query.isError && (
        <div className="remote-connection-notice" role="status">
          {t("pairing.unavailable")}
          <button type="button" onClick={refresh}>
            {t("retry")}
          </button>
        </div>
      )}
      {children}
    </>
  );
};
