import { browserUrl } from "./desktop-browser";

const local = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?=[:/?#]|$)/i;
const host = /^(?:(?:[\p{L}\d-]+\.)+\p{L}{2,}|(?:\d{1,3}\.){3}\d{1,3})(?=[:/?#]|$)/u;
const scheme = /^(?:[a-z][\w+.-]*:\S|(?:https?|javascript|data|file|blob):)/i;

export const panelSearchTarget = (term: string) => {
  if (!term) return;
  const explicit = /^https?:\/\//i.test(term);
  const bare = !/\s/.test(term) && (local.test(term) || host.test(term));
  if (explicit || bare) {
    const prefix = local.test(term) ? "http://" : "https://";
    const url = browserUrl(explicit ? term : prefix + term);
    if (url) return { kind: "address", url } as const;
    return;
  }
  if (scheme.test(term) && !/^(?:site|filetype|intitle|inurl):/i.test(term)) return;
  const url = new URL("https://www.google.com/search");
  url.searchParams.set("q", term);
  return { kind: "google", url } as const;
};
