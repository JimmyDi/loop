(() => {
  if (window.top !== window.self) return;

  let applied = "";
  let pending = false;
  let manual = false;

  const restore = () => {
    const root = document.documentElement;
    if (applied && root?.style.zoom === applied) root.style.zoom = "";
    applied = "";
  };

  const fit = () => {
    pending = false;
    if (manual) return;

    // Measure the site's own layout at the new viewport width before applying any reduction.
    restore();
    const root = document.documentElement;
    const viewport = document.scrollingElement;
    if (!viewport || !viewport.clientWidth || root.style.zoom) return;
    const width = viewport.clientWidth;
    const content = viewport.scrollWidth;
    if (content <= width + 1) return;
    const style = getComputedStyle(root);
    if (Number(style.zoom) !== 1 || style.overflowX === "hidden" || style.overflowX === "clip")
      return;

    root.style.zoom = String(Math.max(0.5, width / content));
    applied = root.style.zoom;
  };

  const schedule = () => {
    if (manual || pending) return;
    pending = true;
    requestAnimationFrame(fit);
  };

  const observer = new ResizeObserver(schedule);
  document.addEventListener("DOMContentLoaded", () => {
    if (manual || !document.body) return;
    observer.observe(document.body);
    schedule();
  });
  window.addEventListener("resize", schedule);
  window.addEventListener("pageshow", schedule);
  window.addEventListener("loop-browser-zoom", () => {
    manual = true;
    observer.disconnect();
    restore();
  });
})();
