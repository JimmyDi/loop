import { pairingLifetimeMs } from "../../shared/remote-devices";

const invitationFragment = () => new URLSearchParams(window.location.hash.slice(1)).get("pair");

const key = "loop.pending-pairing";

export const clearPairingInvitation = (expected?: string): void => {
  try {
    if (expected && JSON.parse(window.sessionStorage.getItem(key) ?? "null")?.token !== expected)
      return;
    window.sessionStorage.removeItem(key);
  } catch {}
};

const retainInvitation = (token: string | null): string => {
  const now = Date.now();
  let restored = "";
  try {
    if (token) {
      window.sessionStorage.setItem(
        key,
        JSON.stringify({
          token,
          origin: window.location.origin,
          expiresAt: now + pairingLifetimeMs,
        }),
      );
    } else {
      const saved = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
      if (
        typeof saved?.token === "string" &&
        saved.origin === window.location.origin &&
        Number.isFinite(saved.expiresAt) &&
        saved.expiresAt > now &&
        saved.expiresAt <= now + pairingLifetimeMs
      )
        restored = saved.token;
      else clearPairingInvitation();
    }
  } catch {
    clearPairingInvitation();
  }
  return token ?? restored;
};

export const acceptPairingUrl = (value: string): string => {
  const link = value.trim();
  const prefix = window.location.origin + "/#pair=";
  if (!link.startsWith(prefix)) return "";
  const token = link.slice(prefix.length);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? retainInvitation(token) : "";
};

export const capturePairingInvitation = (): string => {
  const token = retainInvitation(invitationFragment());
  if (window.location.hash)
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  return token;
};

export const watchPairingInvitation = (receive: (token: string) => void) => {
  const follow = () => {
    if (invitationFragment()) receive(capturePairingInvitation());
  };
  window.addEventListener("hashchange", follow);
  return () => window.removeEventListener("hashchange", follow);
};
