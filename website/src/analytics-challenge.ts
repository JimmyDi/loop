type Widget = {
  render: (
    host: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      callback: (proof: string) => void;
      "expired-callback": () => void;
      "error-callback": () => boolean;
    },
  ) => string;
  remove: (id: string) => void;
};

// The site uses an invisible Turnstile widget only after opt-in.
export const challenge = (key: string, accept: (proof: string) => void) => {
  const context = window as Window & { turnstile?: Widget };
  const host = document.createElement("div");
  const script = document.createElement("script");
  let widget: string | undefined;
  let active = true;
  const render = () => {
    if (!active) return;
    try {
      widget = context.turnstile?.render(host, {
        sitekey: key,
        action: "loop_analytics",
        callback: (proof) => {
          if (active) accept(proof);
        },
        "expired-callback": () => accept(""),
        "error-callback": () => {
          accept("");
          return true;
        },
      });
    } catch {
      accept("");
    }
  };
  document.body.append(host);
  if (context.turnstile) render();
  else {
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.onload = render;
    document.head.append(script);
  }
  return () => {
    active = false;
    script.remove();
    try {
      if (widget) context.turnstile?.remove(widget);
    } catch {
      /* Widget may have been removed by the host. */
    }
    host.remove();
  };
};
