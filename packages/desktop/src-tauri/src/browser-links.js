(() => {
  if (window.top !== window.self) return;

  window.addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted || event.button !== 0 || event.defaultPrevented) return;
      const link = event.target.closest?.("a[href]");
      if (
        !["http:", "https:"].includes(link?.protocol) ||
        link.target.toLowerCase() !== "_blank" ||
        link.hasAttribute("download")
      )
        return;

      // Keep native link handling (including referrer policy and page cancellation) in this tab.
      const target = link.target;
      link.target = "_self";
      setTimeout(() => {
        if (link.target === "_self") link.target = target;
      }, 0);
    },
    true,
  );
})();
