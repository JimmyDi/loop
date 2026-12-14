// @vitest-environment happy-dom
import { cleanup, createEvent, fireEvent, render, waitFor } from "@testing-library/react/pure";
import { expect, test, vi } from "vitest";

import { i18n } from "../../i18n/setup";
import { BrowserControl } from "./BrowserControl";

test("acquires and releases control of the same browser tab", async () => {
  const calls: { action: string; delta?: number; key?: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_path: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const { action } = body;
      calls.push(body);
      if (action === "begin") return Response.json({ token: "preview-token" });
      if (action === "preview") return Response.json({ width: 1280, height: 720, image: "AQ==" });
      return Response.json({});
    }),
  );
  const language = i18n.language;
  const done = vi.fn();
  try {
    await i18n.changeLanguage("en");
    const view = render(<BrowserControl id="example-chat" onDone={done} />);
    const preview = await view.findByRole("button", { name: "Chromium page preview" });
    const wheel = createEvent.wheel(preview, { deltaY: 120 });
    fireEvent(preview, wheel);
    expect(wheel.defaultPrevented).toBe(true);
    await waitFor(() =>
      expect(calls).toContainEqual(expect.objectContaining({ action: "scroll", delta: 120 })),
    );
    vi.spyOn(preview, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 360));
    Object.defineProperty(preview, "setPointerCapture", { value: vi.fn() });
    view.getByRole("button", { name: "Return control" }).focus();
    fireEvent.pointerDown(preview, { pointerId: 1, button: 0, clientX: 100, clientY: 50 });
    expect(document.activeElement).toBe(preview);
    fireEvent.pointerMove(preview, { pointerId: 1, clientX: 125, clientY: 60 });
    fireEvent.pointerUp(preview, { pointerId: 1, button: 0, clientX: 150, clientY: 65 });
    view.getByRole("button", { name: "Return control" }).focus();
    fireEvent.click(preview);
    expect(document.activeElement).toBe(preview);
    fireEvent.keyDown(document.activeElement!, { key: "7" });
    await waitFor(() =>
      expect(calls.filter(({ action }) => action === "pointer" || action === "key")).toEqual([
        expect.objectContaining({ action: "pointer", phase: "down", x: 200, y: 100 }),
        expect.objectContaining({ action: "pointer", phase: "move", x: 250, y: 120 }),
        expect.objectContaining({ action: "pointer", phase: "up", x: 300, y: 130 }),
        expect.objectContaining({ action: "key", key: "7" }),
      ]),
    );
    fireEvent.pointerDown(preview, { pointerId: 1, button: 0, clientX: 100, clientY: 50 });
    fireEvent.pointerCancel(preview, { pointerId: 1 });
    await waitFor(() =>
      expect(calls).toContainEqual(expect.objectContaining({ action: "pointerCancel" })),
    );
    fireEvent.keyDown(preview, { key: "Tab" });
    await waitFor(() =>
      expect(calls).toContainEqual(expect.objectContaining({ action: "key", key: "Tab" })),
    );
    fireEvent.keyDown(preview, { key: "Escape" });
    expect(done).toHaveBeenCalledOnce();
    view.unmount();
    await waitFor(() => expect(calls).toContainEqual(expect.objectContaining({ action: "end" })));
  } finally {
    cleanup();
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
  }
});

test("recovers a preview failure without replaying manual input", async () => {
  let previews = 0;
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_path: string, init: RequestInit) => {
      const { action } = JSON.parse(String(init.body));
      calls.push(action);
      if (action === "begin") return Response.json({ token: "preview-token" });
      if (action === "preview") {
        if (++previews === 2)
          return Response.json({ message: "The browser is busy or unavailable" }, { status: 409 });
        return Response.json({ width: 1280, height: 720, image: "AQ==" });
      }
      return Response.json({});
    }),
  );
  const language = i18n.language;
  try {
    await i18n.changeLanguage("en");
    const view = render(<BrowserControl id="example-chat" onDone={() => {}} />);
    const name = "Chromium page preview";
    fireEvent.keyDown(await view.findByRole("button", { name }), { key: "Tab" });
    await waitFor(() => expect(view.queryByRole("button", { name })).toBeNull());
    expect(await view.findByRole("button", { name })).toBeTruthy();
    expect(calls.filter((action) => action === "begin" || action === "key")).toEqual([
      "begin",
      "key",
    ]);
    expect(view.queryByRole("alert")).toBeNull();
  } finally {
    cleanup();
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
  }
});

test("can request control again after a busy response", async () => {
  let requests = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_path: string, init: RequestInit) => {
      const { action } = JSON.parse(String(init.body));
      if (action === "begin") {
        if (++requests === 1)
          return Response.json({ message: "The browser is busy or unavailable" }, { status: 409 });
        return Response.json({ token: "preview-token" });
      }
      if (action === "preview") return Response.json({ width: 1280, height: 720, image: "AQ==" });
      return Response.json({});
    }),
  );
  const language = i18n.language;
  try {
    await i18n.changeLanguage("en");
    const view = render(<BrowserControl id="example-chat" onDone={() => {}} />);
    fireEvent.click(await view.findByRole("button", { name: "Retry" }));
    expect(await view.findByRole("button", { name: "Chromium page preview" })).toBeTruthy();
    expect(view.queryByRole("alert")).toBeNull();
  } finally {
    cleanup();
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
  }
});
