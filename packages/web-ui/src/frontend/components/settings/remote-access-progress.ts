import type {
  RemoteAccessCommand,
  RemoteAccessPhase,
  RemoteAccessStatus,
  RemoteAccessStep,
} from "../../../shared/remote-access";

const phaseSteps: Record<RemoteAccessPhase, RemoteAccessStep | undefined> = {
  off: undefined,
  installing: "install",
  uninstalling: "install",
  "signing-in": "login",
  "signing-out": "login",
  connecting: "start",
  connected: "start",
  stopping: "start",
  error: undefined,
};

export const remoteAccessProgress = (
  status: RemoteAccessStatus | undefined,
  requested: RemoteAccessCommand | undefined,
  requestStep: RemoteAccessStep | undefined,
) => {
  const phase = status?.phase;
  const current = phase && phaseSteps[phase];
  const active = current !== undefined;
  const connected = phase === "connected";
  const retryDisconnect = phase === "error" && !!status?.disconnectPending;
  const uninstalling = phase === "uninstalling" || requested === "uninstall";
  const accountActivity =
    phase === "signing-out" || (requested === "logout" && !active)
      ? ("signing-out" as const)
      : phase === "signing-in" || requested === "login"
        ? ("signing-in" as const)
        : undefined;
  const busyStep = requested
    ? requested === "logout" && !accountActivity
      ? current
      : requestStep
    : !connected && !status?.download?.paused
      ? current
      : undefined;
  const tunnelActivity =
    phase === "stopping" || (connected && (requested === "stop" || requested === "logout"))
      ? ("stopping" as const)
      : phase === "connecting" || (requested === "start" && !active)
        ? ("connecting" as const)
        : undefined;

  return {
    phase,
    active,
    connected,
    retryDisconnect,
    canDisconnect: retryDisconnect || connected || phase === "stopping",
    current,
    busyStep,
    accountActivity,
    activities: {
      install: uninstalling ? "uninstalling" : undefined,
      login: accountActivity,
      start: tunnelActivity,
    } as const,
    installing: phase === "installing" || requested === "install",
  };
};
