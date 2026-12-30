import { browserUrl } from "./desktop-browser";

type Page = { url: string; title: string; visited: number };

const storageKey = "loop.web.browserHistory";
const limit = 500;
const currentPages = new Map<string, { url: string; title: string }>();

const canRemember = (value: string) => {
  const url = browserUrl(value);
  if (!url || value.length > 4096) return false;
  const privateField =
    /^(?:.*[_-])?(?:token|code|password|secret|signature|key|session|auth|credential)$/i;
  const fragment = new URLSearchParams(url.hash.slice(1).split("?").at(-1));
  return ![...url.searchParams.keys(), ...fragment.keys()].some((key) => privateField.test(key));
};

const read = (): Page[] => {
  try {
    const pages = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(pages)) return [];
    return pages
      .slice(0, limit)
      .filter(
        (page) =>
          typeof page?.url === "string" &&
          typeof page.title === "string" &&
          Number.isFinite(page.visited) &&
          canRemember(page.url),
      );
  } catch {
    return [];
  }
};

const save = (pages: Page[]) => {
  try {
    if (pages.length)
      window.localStorage.setItem(storageKey, JSON.stringify(pages.slice(0, limit)));
    else window.localStorage.removeItem(storageKey);
    return true;
  } catch {
    return false;
  }
};

export const findBrowserHistory = (query: string) => {
  const term = query.trim().toLowerCase();
  return read().filter(
    ({ url, title }) => title.toLowerCase().includes(term) || url.toLowerCase().includes(term),
  );
};

export const recordBrowserPage = (id: string, url: string, title: string) => {
  const last = currentPages.get(id);
  if (last?.url === url && last.title === title) return;
  if (!canRemember(url)) {
    currentPages.delete(id);
    return;
  }
  currentPages.set(id, { url, title });
  const pages = read();
  const page = pages.find((entry) => entry.url === url);
  if (last?.url === url) {
    // Polling a tab must not restore a deleted visit or change the visit time.
    if (page && page.title !== title) {
      page.title = title;
      save(pages);
    }
    return;
  }
  save([{ url, title, visited: Date.now() }, ...pages.filter((entry) => entry.url !== url)]);
};

export const forgetBrowserTab = (id: string) => currentPages.delete(id);

export const removeBrowserPage = (url: string) => save(read().filter((entry) => entry.url !== url));

export const clearBrowserHistory = (since: number) =>
  save(read().filter((entry) => entry.visited < since));
