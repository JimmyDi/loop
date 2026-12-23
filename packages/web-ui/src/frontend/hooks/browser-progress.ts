export type BrowserProgress = number | null | "complete" | undefined;

const minimumVisibleMs = 300;
// Allow the width transition and the delayed fade in BrowserContentPanel.css to finish.
const completionMs = 300;

export const createBrowserProgress = (render: (value: BrowserProgress) => void) => {
  let started: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    started = undefined;
  };

  const start = () => {
    cancel();
    started = performance.now();
    render(null);
  };

  const update = (estimate: number | null) => {
    if (started === undefined || timer !== undefined) start();
    render(estimate === null ? null : Math.round(Math.min(1, Math.max(0, estimate)) * 100));
  };

  const finish = (addressChanged = false) => {
    // A link can finish navigating between two idle status reads.
    if (started === undefined && addressChanged) start();
    if (started === undefined || timer !== undefined) return;
    const remaining = minimumVisibleMs - (performance.now() - started);
    timer = setTimeout(
      () => {
        render("complete");
        timer = setTimeout(() => {
          cancel();
          render(undefined);
        }, completionMs);
      },
      Math.max(0, remaining),
    );
  };

  const reset = () => {
    cancel();
    render(undefined);
  };

  return { start, update, finish, reset, cancel };
};
