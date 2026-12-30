import { withRequestTimeout } from "../lib/request-timeout";
import type { PairingStatus, RemoteSession } from "../../shared/remote-devices";
import { remotePollIntervalMs, setBootstrapSession } from "../lib/remote-session";
import { remoteBootstrapView } from "./remote-bootstrap-view";
import {
  acceptPairingUrl,
  capturePairingInvitation,
  clearPairingInvitation,
  watchPairingInvitation,
} from "./pairing-invitation";

const expiredInvitation = Symbol("expired invitation");

const pairingTimeoutMs = 10_000;

const chatLoadTimeoutMs = 30_000;

export const mountRemoteBootstrap = (loadChat: () => Promise<unknown>): (() => void) => {
  const view = remoteBootstrapView(document);
  let token = capturePairingInvitation();
  let abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let submitted = false;
  let opening = false;
  let revision = 0;
  let retry = () => {};
  const request = <T>(path: string, body?: unknown): Promise<T> =>
    withRequestTimeout<T>(
      async (signal) => {
        const response = await fetch("/api/" + path, {
          method: body ? "POST" : "GET",
          headers: body ? { "Content-Type": "application/json" } : undefined,
          body: body ? JSON.stringify(body) : undefined,
          signal,
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) {
          if (body && response.status === 403) {
            const failure = await response.json().catch(() => null);
            if (failure?.code === "pairing_expired") throw expiredInvitation;
          }
          throw new Error("Pairing request failed");
        }
        return response.json();
      },
      pairingTimeoutMs,
      abort.signal,
    );
  const open = async (session: RemoteSession) => {
    if (disposed || opening) return;
    opening = true;
    clearPairingInvitation();
    clearTimeout(timer);
    view.error();
    view.status("opening");
    try {
      setBootstrapSession(session);
      await withRequestTimeout(loadChat, chatLoadTimeoutMs);
      dispose();
    } catch {
      opening = false;
      if (!disposed) {
        view.error("loadFailed");
        retry = () => window.location.replace("/");
      }
    }
  };
  const poll = async () => {
    const started = revision;
    try {
      const pairing = await request<PairingStatus>("remote-pairing");
      if (disposed || opening || started !== revision) return;
      if (pairing.state === "approved") {
        await check();
      } else {
        view.status(
          pairing.state === "pending" ? "waiting" : pairing.state,
          pairing.state === "pending" ? pairing.confirmation : undefined,
        );
        if (pairing.state === "pending")
          timer = setTimeout(() => void poll(), remotePollIntervalMs);
      }
    } catch {
      if (!disposed && started === revision) {
        view.error("requestFailed");
        retry = () => void poll();
      }
    }
  };
  const check = async () => {
    const started = revision;
    view.error();
    try {
      const session = await request<RemoteSession>("remote-session");
      if (disposed || started !== revision || submitted || opening) return;
      if (session.mode === "remote" && session.authorized) await open(session);
      else if (!token) await poll();
    } catch {
      if (!disposed && started === revision && !submitted) {
        view.error("unavailable");
        retry = () => void check();
      }
    }
  };
  const submit = (event: Event) => {
    event.preventDefault();
    const name = view.input.value.trim();
    if (!name || !token || submitted || opening) return;
    submitted = true;
    const started = ++revision;
    view.busy(true);
    view.error();
    void request<PairingStatus>("remote-pairing", { token, name }).then(
      (pairing) => {
        if (disposed || started !== revision) return;
        token = "";
        clearPairingInvitation();
        submitted = false;
        view.status("waiting", pairing.confirmation);
        timer = setTimeout(() => void poll(), remotePollIntervalMs);
      },
      (error) => {
        if (started !== revision) return;
        submitted = false;
        if (!disposed) {
          view.busy(false);
          if (error === expiredInvitation) {
            clearPairingInvitation(token);
            token = "";
            view.status("expired");
            return;
          }
          view.error("requestFailed");
          retry = () => {
            view.error();
            view.input.focus();
          };
        }
      },
    );
  };
  const receive = (next: string) => {
    if (opening) return;
    revision++;
    abort.abort();
    abort = new AbortController();
    clearTimeout(timer);
    submitted = false;
    token = next;
    view.busy(false);
    view.status();
    void check();
  };
  const unwatch = watchPairingInvitation(receive);
  const useInvitation = (event: Event) => {
    event.preventDefault();
    if (view.invitation.hidden || opening) return;
    const next = acceptPairingUrl(view.url.value);
    if (!next) {
      view.invalid.hidden = false;
      return;
    }
    receive(next);
    view.input.focus();
  };
  const retryAction = () => {
    view.error();
    retry();
  };
  const pagehide = (event: PageTransitionEvent) => {
    if (!event.persisted) dispose();
  };
  const dispose = () => {
    disposed = true;
    unwatch();
    abort.abort();
    clearTimeout(timer);
    view.invitation.removeEventListener("submit", useInvitation);
    view.form.removeEventListener("submit", submit);
    view.retry.removeEventListener("click", retryAction);
    window.removeEventListener("pagehide", pagehide);
  };
  view.invitation.addEventListener("submit", useInvitation);
  view.form.addEventListener("submit", submit);
  view.retry.addEventListener("click", retryAction);
  window.addEventListener("pagehide", pagehide);
  view.busy(false);
  view.status(token ? undefined : "checking");
  void check();
  return dispose;
};
