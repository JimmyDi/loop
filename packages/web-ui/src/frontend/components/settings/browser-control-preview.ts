import { command } from "../../lib/api";

export const browserControlEndpoint = "/settings/browser/control";
export type BrowserFrame = { image: string; width: number; height: number };

export const pollBrowserPreview = (
  id: string,
  token: string,
  onFrame: (frame: BrowserFrame | undefined) => void,
  onError: (error: unknown) => void,
) => {
  let active = true;
  let polling = false;
  let requested = false;
  let timer: ReturnType<typeof setTimeout>;
  let previous: BrowserFrame | undefined;
  let failures = 0;
  let unchanged = 0;

  const refresh = async () => {
    polling = true;
    requested = false;
    let delay = 450;
    try {
      if (document.hidden) {
        await command(browserControlEndpoint, { id, token, action: "heartbeat" });
        delay = 7_000;
      } else {
        const frame = await command<BrowserFrame>(browserControlEndpoint, {
          id,
          token,
          action: "preview",
        });
        if (!active || document.hidden) return;
        const same =
          previous?.image === frame.image &&
          previous.width === frame.width &&
          previous.height === frame.height;
        unchanged = same ? unchanged + 1 : 0;
        if (!same) onFrame(frame);
        previous = frame;
        if (unchanged >= 2) delay = 1_500;
      }
      failures = 0;
    } catch (error) {
      if (!active) return;
      previous = undefined;
      unchanged = 0;
      onFrame(undefined);
      if (++failures >= 3) {
        stop();
        onError(error);
      }
    } finally {
      polling = false;
      if (active) timer = setTimeout(() => void refresh(), requested ? 0 : delay);
    }
  };

  const refreshNow = () => {
    if (!active) return;
    unchanged = 0;
    clearTimeout(timer);
    if (polling) requested = true;
    else void refresh();
  };
  const stop = () => {
    active = false;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", refreshNow);
  };
  document.addEventListener("visibilitychange", refreshNow);
  void refresh();
  return { refreshNow, stop };
};
