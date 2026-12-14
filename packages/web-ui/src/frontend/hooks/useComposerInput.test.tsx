import { expect, test, vi } from "vitest";
import { Window } from "happy-dom";

test("composer respects IME composition and pastes plain text", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };

  Object.assign(globalThis, { window, document: window.document });

  try {
    const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
    const { useComposerInput } = await import("./useComposerInput");
    const element = window.document.createElement("div");
    let submitted = 0;
    let changed = "";
    const { result } = renderHook(() =>
      useComposerInput(
        "",
        (text) => {
          changed = text;
        },
        () => {
          submitted++;
        },
      ),
    );

    result.current.ref.current = element as unknown as HTMLDivElement;
    const event = {
      key: "Enter",
      shiftKey: false,
      nativeEvent: { isComposing: false },
      keyCode: 13,
      preventDefault() {},
    };

    act(() => {
      result.current.onCompositionStart();
      result.current.onKeyDown(event as unknown as Parameters<typeof result.current.onKeyDown>[0]);
    });
    expect(submitted).toBe(0);
    act(() => {
      result.current.onCompositionEnd();
      result.current.onKeyDown(event as unknown as Parameters<typeof result.current.onKeyDown>[0]);
    });
    expect(submitted).toBe(1);
    element.innerText = "plain";
    act(() => result.current.onInput());
    expect(changed).toBe("plain");
    cleanup();
  } finally {
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("touch keyboard Enter inserts a line; Ctrl Enter still submits", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  window.matchMedia = () => ({ matches: true }) as ReturnType<typeof window.matchMedia>;
  const { renderHook, cleanup } = await import("@testing-library/react/pure");
  try {
    const { useComposerInput } = await import("./useComposerInput");
    let submitted = 0;
    let prevented = 0;
    const { result } = renderHook(() =>
      useComposerInput(
        "",
        () => {},
        () => submitted++,
      ),
    );
    const event = {
      key: "Enter",
      shiftKey: false,
      ctrlKey: false,
      nativeEvent: { isComposing: false },
      preventDefault: () => prevented++,
    };
    result.current.onKeyDown(event as unknown as Parameters<typeof result.current.onKeyDown>[0]);
    expect(submitted).toBe(0);
    expect(prevented).toBe(0);
    result.current.onKeyDown({ ...event, ctrlKey: true } as unknown as Parameters<
      typeof result.current.onKeyDown
    >[0]);
    expect(submitted).toBe(1);
    expect(prevented).toBe(1);
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("the send shortcut uses Command on macOS and Control on Windows outside IME composition", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { renderHook, act, cleanup } = await import("@testing-library/react/pure");
  const { useComposerPreferences } = await import("../state/composer-preferences");
  try {
    const { useComposerInput } = await import("./useComposerInput");
    const submit = vi.fn();
    const { result } = renderHook(() => useComposerInput("", () => {}, submit));
    act(() => useComposerPreferences.getState().setCtrlEnterToSend(true));
    const press = (modifiers: ConstructorParameters<typeof window.KeyboardEvent>[1] = {}) => {
      const event = new window.KeyboardEvent("keydown", { key: "Enter", ...modifiers });
      const preventDefault = vi.fn();
      result.current.onKeyDown({
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        key: event.key,
        nativeEvent: event,
        preventDefault,
      } as unknown as Parameters<typeof result.current.onKeyDown>[0]);
      return preventDefault;
    };
    Object.defineProperty(window.navigator, "platform", { value: "Win32", configurable: true });
    expect(press()).not.toHaveBeenCalled();
    expect(press({ metaKey: true })).not.toHaveBeenCalled();
    expect(press({ ctrlKey: true, shiftKey: true })).not.toHaveBeenCalled();
    expect(press({ ctrlKey: true, altKey: true })).not.toHaveBeenCalled();
    expect(press({ ctrlKey: true, isComposing: true })).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(press({ ctrlKey: true })).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledOnce();

    Object.defineProperty(window.navigator, "platform", { value: "MacIntel" });
    expect(press({ metaKey: true, isComposing: true })).not.toHaveBeenCalled();
    expect(press({ metaKey: true, ctrlKey: true })).not.toHaveBeenCalled();
    expect(press({ ctrlKey: true })).not.toHaveBeenCalled();
    expect(press()).not.toHaveBeenCalled();
    expect(press({ metaKey: true })).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    useComposerPreferences.getState().setCtrlEnterToSend(false);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
