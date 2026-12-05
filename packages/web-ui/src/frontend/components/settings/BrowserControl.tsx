import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { BrowserControlCommand } from "../../../shared/browser-settings";
import { command } from "../../lib/api";
import { ActionButton } from "../ui/ActionButton";
import { ErrorNotice } from "../ui/ErrorNotice";
import { browserControlEndpoint as endpoint, pollBrowserPreview } from "./browser-control-preview";
import type { BrowserFrame } from "./browser-control-preview";
import { useBrowserPreviewPointer } from "./useBrowserPreviewPointer";
import "./BrowserControl.css";

const keys = new Set([
  "Tab",
  "Enter",
  "Backspace",
  "Escape",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
]);
type WithoutToken<T> = T extends { token: string } ? Omit<T, "token"> : never;
type Input = WithoutToken<
  Extract<
    BrowserControlCommand,
    { x: number } | { action: "pointerCancel" | "scroll" | "key" | "text" }
  >
>;

export const BrowserControl = ({
  id,
  onDone,
  tabId,
  inDialog = false,
}: {
  id: string;
  onDone(): void;
  tabId?: string;
  inDialog?: boolean;
}) => {
  const { t } = useTranslation();
  const [frame, setFrame] = useState<BrowserFrame>();
  const [error, setError] = useState<unknown>();
  const [inputError, setInputError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  const [token, setToken] = useState<string>();
  const pending = useRef(Promise.resolve());
  const preview = useRef<ReturnType<typeof pollBrowserPreview> | undefined>(undefined);
  const activeToken = useRef<string | undefined>(undefined);

  useEffect(() => {
    let active = true;
    let lease: string | undefined;
    const release = async () => {
      if (!lease) return;
      const token = lease;
      lease = undefined;
      if (activeToken.current === token) activeToken.current = undefined;
      await command(endpoint, { id, token, action: "end" }).catch(() => {});
    };
    const start = async () => {
      try {
        const result = await command<{ token: string }>(endpoint, { id, action: "begin", tabId });
        lease = result.token;
        if (!active) return void release();
        activeToken.current = lease;
        setToken(lease);
        preview.current = pollBrowserPreview(id, lease, setFrame, (error) => {
          setToken(undefined);
          void release().then(() => {
            if (active) setError(error);
          });
        });
      } catch (error) {
        if (active) setError(error);
      }
    };
    void Promise.resolve().then(() => {
      if (active) void start();
    });
    return () => {
      active = false;
      preview.current?.stop();
      preview.current = undefined;
      void release();
    };
  }, [id, tabId, attempt]);

  const send = useCallback(
    (input: Input) => {
      if (!token || activeToken.current !== token) return;
      pending.current = pending.current
        .then(async () => {
          if (activeToken.current !== token) return;
          await command(endpoint, { id, token, ...input });
          if (activeToken.current === token) {
            setInputError(undefined);
            preview.current?.refreshNow();
          }
        })
        .catch((error: unknown) => {
          if (activeToken.current === token) setInputError(error);
        });
      return pending.current;
    },
    [id, token],
  );

  const bindPreviewWheel = useCallback(
    (element: HTMLButtonElement | null) => {
      if (!element) return;
      const onWheel = (event: WheelEvent) => {
        event.preventDefault();
        event.stopPropagation();
        void send({
          action: "scroll",
          delta: Math.max(-4000, Math.min(4000, event.deltaY)),
        });
      };
      // React's delegated wheel listener is passive and cannot prevent host scrolling.
      element.addEventListener("wheel", onWheel, { passive: false });
      return () => element.removeEventListener("wheel", onWheel);
    },
    [send],
  );
  const pointer = useBrowserPreviewPointer(frame, token, send);
  return (
    <div className="browser-control">
      {!inDialog && (
        <>
          <div className="browser-control-header">
            <h3 className="settings-section-title">{t("browserTakeover")}</h3>
            <ActionButton onClick={onDone}>{t("browserReleaseControl")}</ActionButton>
          </div>
          <p>{t("browserControlHint")}</p>
        </>
      )}
      <ErrorNotice error={error ?? inputError} />
      {Boolean(error) && (
        <ActionButton
          onClick={() => {
            setError(undefined);
            setInputError(undefined);
            setAttempt((value) => value + 1);
          }}
        >
          {t("retry")}
        </ActionButton>
      )}
      {frame ? (
        <button
          ref={bindPreviewWheel}
          className="browser-control-screen"
          type="button"
          aria-label={t("browserControlScreen")}
          {...pointer}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onDone();
              return;
            }
            if (event.metaKey || event.ctrlKey || event.altKey) return;
            if (keys.has(event.key) || /^[0-9]$/.test(event.key)) {
              event.preventDefault();
              void send({
                action: "key",
                key: event.shiftKey && event.key === "Tab" ? "Shift+Tab" : event.key,
              });
            } else if (event.key.length === 1) {
              event.preventDefault();
              void send({ action: "text", text: event.key });
            }
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text/plain").slice(0, 2_000);
            if (text) {
              event.preventDefault();
              void send({ action: "text", text });
            }
          }}
        >
          <img draggable={false} src={"data:image/jpeg;base64," + frame.image} alt="" />
        </button>
      ) : (
        !error && <p>{t("loading")}</p>
      )}
    </div>
  );
};
