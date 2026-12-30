import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import QRCode from "qrcode";

import type { PairingInvite, RemoteDevicesStatus } from "../../shared/remote-devices";
import { remoteApi } from "../lib/api";
import { remotePollIntervalMs } from "../lib/remote-session";
import { useAsyncAction } from "./useAsyncAction";

export type TunnelReadiness = boolean | "checking";

export const useRemoteDevices = (connected: TunnelReadiness = true) => {
  const [invitation, setInvitation] = useState<
    PairingInvite & { connectionId: string; qr: string }
  >();
  const [revision, setRevision] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<unknown>();
  const action = useAsyncAction();
  const query = useQuery({
    queryKey: ["remote-devices"],
    queryFn: ({ signal }) =>
      remoteApi.request<RemoteDevicesStatus>("/remote-access/devices", { signal }),
    retry: false,
    refetchInterval: remotePollIntervalMs,
  });
  const ready = connected === true && !query.isError;
  // Keep a valid invitation through a failed poll, but wait for confirmation before issuing one.
  const current =
    connected !== false && query.data?.connected ? query.data.connectionId : undefined;
  const connectionId = ready || invitation?.connectionId === current ? current : undefined;
  const waiting = !!query.data?.pending.length;
  useEffect(() => {
    setInvitation(undefined);
    setGenerationError(undefined);
    if (!connectionId || waiting) {
      setGenerating(false);
      return;
    }
    const abort = new AbortController();
    setGenerating(true);
    void (async () => {
      try {
        const next = await remoteApi.request<PairingInvite>("/remote-access/pairing", {
          method: "POST",
          signal: abort.signal,
        });
        const qr = await QRCode.toDataURL(next.url, {
          width: 208,
          margin: 2,
          errorCorrectionLevel: "M",
        });
        if (next.expiresAt <= Date.now()) throw new Error("Pairing invitation expired");
        if (!abort.signal.aborted) setInvitation({ ...next, connectionId, qr });
      } catch (error) {
        if (!abort.signal.aborted) setGenerationError(error);
      } finally {
        if (!abort.signal.aborted) setGenerating(false);
      }
    })();
    return () => abort.abort();
  }, [connectionId, waiting, revision]);
  useEffect(() => {
    if (!invitation || invitation.connectionId !== connectionId || waiting) return;
    const timer = setTimeout(
      () => {
        setInvitation(undefined);
        setRevision((value) => value + 1);
      },
      Math.max(0, invitation.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [invitation, connectionId, waiting]);
  const invite =
    ready && !waiting && invitation?.connectionId === connectionId ? invitation : undefined;
  const createInvite = () => setRevision((value) => value + 1);
  const decide = (id: string, approve: boolean) =>
    action.run(async () => {
      await remoteApi.command("/remote-access/pairing/" + id, { approve });
      await query.refetch();
    });
  const revoke = (id: string) =>
    action.run(async () => {
      await remoteApi.command("/remote-access/devices/" + id, undefined, "DELETE");
      await query.refetch();
    });
  return {
    query,
    invite,
    qr: invite?.qr,
    createInvite,
    decide,
    revoke,
    generating,
    pending: action.pending,
    error: generationError ?? action.error ?? query.error,
  };
};
