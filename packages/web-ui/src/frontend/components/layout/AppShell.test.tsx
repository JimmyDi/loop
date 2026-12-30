import { expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";

import "../../i18n/setup";
import { AppShell } from "./AppShell";

test("AppShell exposes its accessible content and state", () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AppShell />
    </QueryClientProvider>,
  );

  expect(html).toContain("app-shell");
  expect(html).toContain("Resize sidebar");
  expect(html).toContain("Projects");
  client.clear();
});

test("a collapsed desktop sidebar switches to a keyboard-accessible drawer and back", async () => {
  const window = new Window();
  const media = Object.assign(new window.EventTarget(), { matches: false });
  const match = window.matchMedia.bind(window);
  window.matchMedia = (query) =>
    query.includes("max-width: 767px")
      ? (media as unknown as ReturnType<typeof match>)
      : match(query);
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
    EventSource: globalThis.EventSource,
  };
  class Source {
    close() {}
    addEventListener() {}
    removeEventListener() {}
  }
  Object.assign(globalThis, {
    window,
    document: window.document,
    EventSource: Source,
    fetch: async () => new Response(null, { status: 503 }),
  });
  const { render, act, cleanup, fireEvent } = await import("@testing-library/react/pure");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    const view = render(
      <QueryClientProvider client={client}>
        <AppShell />
      </QueryClientProvider>,
    );
    const shell = view.container.querySelector(".app-shell")!;
    const content = view.container.querySelector(".sidebar-content")!;
    const toggle = view.container.querySelector<HTMLButtonElement>(".web-sidebar-toggle")!;
    expect(shell.getAttribute("data-sidebar-collapsed")).toBe("false");
    await act(() => {
      toggle.click();
    });
    expect(shell.getAttribute("data-sidebar-collapsed")).toBe("true");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(content.hasAttribute("inert")).toBe(true);
    expect(view.container.querySelector(".navigation-bar")!.hasAttribute("inert")).toBe(true);
    const resize = (matches: boolean) =>
      act(() => {
        media.matches = matches;
        media.dispatchEvent(new window.Event("change"));
      });
    await resize(true);
    expect(view.container.querySelector(".navigation-bar")).toBeNull();
    expect(content.hasAttribute("inert")).toBe(false);
    const drawer = view.container.querySelector<HTMLElement>(".sidebar-container")!;
    const main = view.container.querySelector<HTMLElement>(".app-shell-content")!;
    const folder = main.querySelector<HTMLButtonElement>(".session-folder")!;
    expect(drawer.inert).toBe(true);
    expect(main.inert).toBe(false);
    fireEvent.click(folder);
    expect(drawer.inert).toBe(false);
    expect(main.inert).toBe(true);
    const first = drawer.querySelector<HTMLButtonElement>(".sidebar-close")!;
    const menu = drawer.querySelector<HTMLButtonElement>(
      ".sidebar-scroll + .sidebar-menu .sidebar-menu-trigger",
    )!;
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(menu);
    fireEvent.click(menu);
    const [settings, feedback] = view.getAllByRole("menuitem");
    expect(document.activeElement).toBe(settings);
    expect(settings.tabIndex).toBe(0);
    expect(feedback.tabIndex).toBe(0);
    fireEvent.keyDown(settings, { key: "Tab" });
    expect(view.queryByRole("menu")).toBeTruthy();
    feedback.focus();
    fireEvent.keyDown(feedback, { key: "Escape" });
    expect(view.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(menu);
    expect(main.inert).toBe(true);
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(document.activeElement).toBe(folder);
    expect(main.inert).toBe(false);
    expect(drawer.inert).toBe(true);
    fireEvent.click(folder);
    fireEvent.click(view.container.querySelector(".sidebar-scrim")!);
    expect(document.activeElement).toBe(folder);
    expect(drawer.inert).toBe(true);
    window.document.head.innerHTML = '<meta name="loop-remote" content="1">';
    fireEvent.click(folder);
    fireEvent.click(menu);
    expect(view.getAllByRole("menuitem")).toHaveLength(1);
    const link = view.getByRole("menuitem", { name: "Feedback" });
    link.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(link);
    expect(view.queryByRole("menu")).toBeNull();
    expect(drawer.inert).toBe(true);
    expect(document.activeElement).toBe(folder);
    fireEvent.click(folder);
    await resize(false);
    expect(shell.getAttribute("data-sidebar")).toBe("false");
    expect(content.hasAttribute("inert")).toBe(true);
    expect(main.inert).toBe(false);
    expect(drawer.querySelector(".sidebar-menu")).toBeNull();
    await act(() => {
      window.dispatchEvent(new window.Event("loop:toggle-desktop-sidebar"));
    });
    expect(content.hasAttribute("inert")).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(view.container.querySelector(".navigation-bar")!.hasAttribute("inert")).toBe(false);
    expect(view.container.querySelector(".sidebar-content")).toBe(content);

    // The chat folder can set the open flag before the viewport becomes narrow.
    folder.focus();
    fireEvent.click(folder);
    expect(main.inert).toBe(false);
    await resize(true);
    expect(main.inert).toBe(true);
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Escape" });
    expect(drawer.inert).toBe(true);
    expect(main.inert).toBe(false);
    expect(document.activeElement).toBe(folder);
  } finally {
    cleanup();
    client.clear();
    await new Promise((resolve) => setTimeout(resolve, 20));
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
