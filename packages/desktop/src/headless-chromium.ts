import type { Browser } from "playwright-core";

import type { ChromiumInstance } from "./chromium-guard";

export const createHeadlessChromium = (
  launch: (reason: string) => Promise<ChromiumInstance>,
  onDisconnect: (instance: Browser) => void,
) => {
  let browser: Promise<ChromiumInstance> | undefined;
  let stopping: Promise<void> | undefined;
  const stop = async () => {
    const current = browser;
    if (!current) return stopping;
    browser = undefined;
    const closing = current.then(
      (instance) => instance.close(),
      () => {},
    );
    stopping = closing;
    try {
      await closing;
    } finally {
      if (stopping === closing) stopping = undefined;
    }
  };

  const start = (reason: string) => {
    if (!browser) {
      const starting = Promise.resolve(stopping).then(() => launch(reason));
      browser = starting;
      void starting.then(
        ({ browser: instance }) => {
          instance.once("disconnected", () => {
            if (browser === starting) browser = undefined;
            onDisconnect(instance);
          });
        },
        () => {
          if (browser === starting) browser = undefined;
        },
      );
    }
    return browser;
  };

  return {
    start,
    stop,
    current: () => browser,
    touch: () =>
      void browser?.then(
        (instance) => instance.touch?.(),
        () => {},
      ),
  };
};
