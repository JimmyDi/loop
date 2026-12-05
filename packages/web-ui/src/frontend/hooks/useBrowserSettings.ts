import { useEffect, useState } from "react";

import type { BrowserSettings, BrowserSettingsSnapshot } from "../../shared/browser-settings";
import { api, command } from "../lib/api";

const endpoint = "/settings/browser";

export const useBrowserSettings = () => {
  const [snapshot, setSnapshot] = useState<BrowserSettingsSnapshot>();
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState<"closed" | "loggedOut">();

  useEffect(() => {
    if (busy) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const value = await api<BrowserSettingsSnapshot>(endpoint, { signal: abort.signal });
        if (!abort.signal.aborted) {
          setSnapshot(value);
          setNow(Date.now());
        }
      } catch (error) {
        if (!abort.signal.aborted) setError(error);
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(() => void refresh(), 1_000);
      }
    };
    void refresh();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [busy]);

  const update = async (
    body: BrowserSettings | { id: string; logout: boolean },
    method: "PUT" | "DELETE",
  ) => {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      setSnapshot(await command<BrowserSettingsSnapshot>(endpoint, body, method));
      if ("logout" in body) setNotice(body.logout ? "loggedOut" : "closed");
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  };

  return { snapshot, setSnapshot, now, busy, error, notice, update };
};
