import { expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import "../../i18n/setup";
import { ComposerInput } from "./ComposerInput";
import { Window } from "happy-dom";
import { useState } from "react";
import { useWorkspace } from "../../state/workspace-store";

test("mixed pasted files all become attachments without inserting clipboard HTML", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  let files: File[] = [];
  try {
    const view = render(
      <ComposerInput
        value="Draft"
        onChange={() => {}}
        onSubmit={() => {}}
        disabled={false}
        placeholder="Message"
        onFiles={(value) => {
          files = value;
        }}
      />,
    );
    const image = new File(["test"], "test.png", { type: "image/png" });
    const source = new File(["example = 1"], "example.py", { type: "text/plain" });
    const markdown = new File(["# Example"], "notes.md", { type: "text/markdown" });
    fireEvent.paste(view.getByRole("textbox"), {
      clipboardData: { files: [image, source, markdown], getData: () => "<img>" },
    });
    expect(files).toEqual([image, source, markdown]);
    expect(view.getByRole("textbox").textContent).toBe("Draft");
    fireEvent.paste(view.getByRole("textbox"), {
      clipboardData: { files: [source], getData: () => "" },
    });
    expect(files).toEqual([source]);
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("ComposerInput exposes its accessible content and state", () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ComposerInput
        value=""
        onChange={() => {}}
        onSubmit={() => {}}
        disabled
        placeholder="Message"
      />
    </QueryClientProvider>,
  );

  expect(html).toContain('role="textbox"');
  expect(html).toContain('contentEditable="false"');
  expect(html).toContain('aria-multiline="true"');
  client.clear();
});

test("selected skills appear beside text and Backspace removes them only at the text start", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  const state = useWorkspace.getState();
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    useWorkspace.setState({ skills: { example: [{ id: "skill-one", name: "Review" }] } });
    const view = render(
      <ComposerInput
        sessionId="example"
        value="Draft"
        onChange={() => {}}
        onSubmit={() => {}}
        disabled={false}
        placeholder="Message"
      />,
    );
    const input = view.getByRole("textbox");
    const token = view.getByText("Review").closest(".composer-skill-token")!;
    expect(token.parentElement).toBe(input.parentElement);
    fireEvent.click(token);
    expect(useWorkspace.getState().skills.example).toEqual([{ id: "skill-one", name: "Review" }]);
    expect(input.textContent).toBe("Draft");
    const selection = document.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(input);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.keyDown(input, { key: "Backspace" });
    expect(useWorkspace.getState().skills.example).toHaveLength(1);
    range.selectNodeContents(input);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.keyDown(input, { key: "Backspace", isComposing: true, keyCode: 229 });
    expect(useWorkspace.getState().skills.example).toHaveLength(1);
    fireEvent.keyDown(input, { key: "Backspace" });
    expect(useWorkspace.getState().skills.example).toEqual([]);
    expect(view.queryByText("Review")).toBeNull();
    expect(input.textContent).toBe("Draft");
  } finally {
    cleanup();
    useWorkspace.setState(state, true);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("select all and double-click span the entire draft including skill labels", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  const state = useWorkspace.getState();
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    useWorkspace.setState({
      skills: { example: [{ id: "skill-one", name: "Vocabulary quiz", offset: 2 }] },
    });
    const Example = () => {
      const [value, setValue] = useState("用 检查配置");
      return (
        <ComposerInput
          sessionId="example"
          value={value}
          onChange={setValue}
          onSubmit={() => {}}
          disabled={false}
          placeholder="Message"
        />
      );
    };
    const view = render(<Example />);
    const [left, right] = view.getAllByRole("textbox");
    const selection = document.getSelection()!;
    const selectedText = "用 Vocabulary quiz检查配置";
    expect(fireEvent.keyDown(right!, { key: "a", ctrlKey: true })).toBe(false);
    expect(selection.toString()).toBe(selectedText);
    const area = right!.parentElement!;
    expect(area.dataset.selectAll).toBe("true");
    // An editing host may narrow the native selection after the shortcut.
    const partial = document.createRange();
    partial.selectNodeContents(right!);
    selection.removeAllRanges();
    selection.addRange(partial);
    const copy = vi.fn();
    fireEvent.copy(right!, { clipboardData: { setData: copy } });
    expect(copy).toHaveBeenCalledWith("text/plain", selectedText);
    fireEvent.pointerDown(left!);
    expect(area.dataset.selectAll).toBe("false");
    selection.collapse(left!.firstChild!, 0);
    fireEvent.doubleClick(left!);
    expect(selection.toString()).toBe(selectedText);
    expect(area.dataset.selectAll).toBe("true");
    selection.collapse(right!.firstChild!, 0);
    expect(fireEvent.keyDown(right!, { key: "a", metaKey: true })).toBe(false);
    expect(selection.toString()).toBe(selectedText);
    fireEvent.keyDown(right!, { key: "Backspace" });
    expect(view.getByRole("textbox").textContent).toBe("");
    expect(useWorkspace.getState().skills.example).toEqual([]);
  } finally {
    cleanup();
    useWorkspace.setState(state, true);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("arrow keys cross selected skill labels and left-side edits preserve the draft", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  const state = useWorkspace.getState();
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    useWorkspace.setState({
      drafts: { example: "后半句" },
      skills: { example: [{ id: "skill-one", name: "Vocabulary quiz" }] },
    });
    let draft = "";
    const Example = () => {
      const [value, setValue] = useState("后半句");
      draft = value;
      return (
        <ComposerInput
          sessionId="example"
          value={value}
          onChange={(text, following) => {
            useWorkspace.getState().draft("example", text, following);
            setValue(text);
          }}
          onSubmit={() => {}}
          disabled={false}
          placeholder="Message"
        />
      );
    };
    const view = render(<Example />);
    const right = view.getByRole("textbox");
    const selection = document.getSelection()!;
    selection.collapse(right.firstChild!, 0);
    expect(fireEvent.keyDown(right, { key: "ArrowLeft" })).toBe(false);
    const [left] = view.getAllByRole("textbox");
    expect(document.activeElement).toBe(left);
    expect(left!.dataset.emptySegment).toBe("true");
    left!.textContent = "前半句 ";
    selection.collapse(left!.firstChild!, 4);
    fireEvent.input(left!);
    expect(left!.dataset.emptySegment).toBe("false");
    expect(left!.textContent).toBe("前半句 ");
    expect(right.textContent).toBe("后半句");
    expect(draft).toBe("前半句 后半句");
    expect(fireEvent.keyDown(left!, { key: "ArrowRight" })).toBe(false);
    expect(document.activeElement).toBe(right);
    expect(selection.anchorOffset).toBe(0);
    expect(fireEvent.keyDown(right, { key: "Backspace" })).toBe(false);
    expect(view.getByRole("textbox").textContent).toBe(draft);
  } finally {
    cleanup();
    useWorkspace.setState(state, true);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("repeated arrow input beside a selected skill rejects native function-key codes", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  const state = useWorkspace.getState();
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const changes: string[] = [];
  try {
    useWorkspace.setState({ skills: { example: [{ id: "skill-one", name: "Vocabulary quiz" }] } });
    const view = render(
      <ComposerInput
        sessionId="example"
        value=""
        onChange={(text) => changes.push(text)}
        onSubmit={() => {}}
        disabled={false}
        placeholder="Message"
      />,
    );
    const input = view.getByRole("textbox");
    const insert = (data: string, inputType: string) =>
      fireEvent(
        input,
        new window.InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          data,
          inputType,
        }) as unknown as Event,
      );

    const selection = document.getSelection()!;
    input.append(" ");
    selection.collapse(input.firstChild!, 1);
    const move = vi.fn();
    selection.modify = move;
    for (let repeat = 0; repeat < 3; repeat++) {
      expect(fireEvent.keyDown(input, { key: "ArrowLeft", repeat: repeat > 0 })).toBe(false);
      expect(fireEvent.keyDown(input, { key: "\uF702", repeat: repeat > 0 })).toBe(false);
      expect(insert("\uF702", "insertText")).toBe(false);
    }
    input.textContent = "";
    for (let repeat = 0; repeat < 3; repeat++) {
      input.append("\uF702");
      fireEvent.input(input);
    }
    expect(move.mock.calls).toEqual(Array.from({ length: 3 }, () => ["move", "left", "character"]));
    expect(fireEvent.keyDown(input, { key: "ArrowLeft", shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(input, { key: "ArrowLeft", isComposing: true, keyCode: 229 })).toBe(
      true,
    );
    expect(input.textContent).toBe("");
    expect(changes).toEqual([]);
    expect(view.getByText("Vocabulary quiz")).toBeTruthy();
    expect(insert("←", "insertText")).toBe(true);
    expect(insert("左", "insertCompositionText")).toBe(true);

    fireEvent.compositionStart(input);
    input.innerHTML = "中文\uF702<div>←下一行</div>";
    fireEvent.compositionEnd(input);
    expect(input.innerHTML).toBe("中文<div>←下一行</div>");
    expect(changes).toEqual(["中文\n←下一行"]);
  } finally {
    cleanup();
    useWorkspace.setState(state, true);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("copying a user message and pasting restores skill tokens, text and existing selections", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    DOMParser: globalThis.DOMParser,
    ClipboardItem: globalThis.ClipboardItem,
  };
  const state = useWorkspace.getState();
  let copied: Record<string, Blob> = {};
  Object.assign(globalThis, {
    window,
    document: window.document,
    DOMParser: window.DOMParser,
    ClipboardItem: class {
      constructor(public data: Record<string, Blob>) {}
    },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      userAgent: window.navigator.userAgent,
      clipboard: {
        write: async (items: { data: Record<string, Blob> }[]) => {
          copied = items[0]!.data;
        },
      },
    },
  });
  const { render, fireEvent, cleanup, act } = await import("@testing-library/react/pure");
  const { UserMessage } = await import("./UserMessage");
  const a = { id: "a".repeat(24), name: "Review" };
  const b = { id: "b".repeat(24), name: "Review" };
  const existing = { id: "c".repeat(24), name: "Existing" };
  let changed = "";
  const edits: string[] = [];
  const pauseVoice = () => edits.push("pause");
  window.addEventListener("loop-voice-edit", pauseVoice);
  try {
    useWorkspace.setState({ skills: { example: [existing] } });
    const view = render(
      <>
        <UserMessage
          message={{ role: "user", content: "<img>Task", timestamp: 0 }}
          skills={[a, b]}
        />
        <ComposerInput
          sessionId="example"
          value="Before after"
          onChange={(text) => {
            edits.push("change");
            changed = text;
          }}
          onSubmit={() => {}}
          disabled={false}
          placeholder="Message"
        />
      </>,
    );
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Copy message" })));
    const plain = await copied["text/plain"]!.text();
    const html = await copied["text/html"]!.text();
    expect(plain).toBe("Review Review <img>Task");
    const input = view.getByRole("textbox");
    const range = document.createRange();
    range.setStart(input.firstChild!, 7);
    range.collapse(true);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    fireEvent.paste(input, {
      clipboardData: {
        files: [],
        getData: (type: string) => (type === "text/html" ? html : plain),
      },
    });
    expect(changed).toBe("Before <img>Taskafter");
    expect(edits).toEqual(["pause", "change"]);
    expect(input.querySelector("img")).toBeNull();
    expect(useWorkspace.getState().skills.example).toEqual([existing, a, b]);
    expect(view.container.querySelectorAll(".composer-skill-token")).toHaveLength(3);
    fireEvent.paste(input, {
      clipboardData: {
        files: [],
        getData: (type: string) => (type === "text/html" ? html : plain),
      },
    });
    expect(useWorkspace.getState().skills.example).toEqual([existing, a, b]);
    fireEvent.paste(input, {
      clipboardData: {
        files: [],
        getData: (type: string) => (type === "text/html" ? "<strong>Review</strong>" : " Review"),
      },
    });
    expect(useWorkspace.getState().skills.example).toHaveLength(3);
    expect(input.querySelector("strong")).toBeNull();
  } finally {
    window.removeEventListener("loop-voice-edit", pauseVoice);
    cleanup();
    useWorkspace.setState(state, true);
    Object.assign(globalThis, {
      window: previous.window,
      document: previous.document,
      DOMParser: previous.DOMParser,
      ClipboardItem: previous.ClipboardItem,
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: previous.navigator,
    });
    await window.happyDOM.close();
  }
});

test("focus waits for editability and later readiness changes preserve focus and caret", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  try {
    const trigger = window.document.createElement("button");
    window.document.body.append(trigger);
    trigger.focus();
    let changed = "";
    const props = {
      value: "Draft",
      onChange: (text: string) => {
        changed = text;
      },
      onSubmit: () => {},
      placeholder: "Message",
    };
    const view = render(<ComposerInput {...props} disabled />);
    const input = view.getByRole("textbox");
    expect(document.activeElement).toBe(trigger);
    expect(document.getSelection()!.rangeCount).toBe(0);

    view.rerender(<ComposerInput {...props} disabled={false} />);
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("contenteditable")).toBe("true");
    const selection = document.getSelection()!;
    expect(selection.isCollapsed).toBe(true);
    expect(selection.anchorNode).toBe(input);
    expect(selection.anchorOffset).toBe(input.childNodes.length);
    input.append(" typed");
    fireEvent.input(input);
    expect(changed).toBe("Draft typed");

    const range = document.createRange();
    range.setStart(input.firstChild!, 2);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    view.rerender(<ComposerInput {...props} disabled />);
    view.rerender(<ComposerInput {...props} disabled={false} />);
    expect(selection.anchorOffset).toBe(2);

    trigger.focus();
    view.rerender(<ComposerInput {...props} disabled />);
    view.rerender(<ComposerInput {...props} disabled={false} />);
    expect(document.activeElement).toBe(trigger);

    view.rerender(<ComposerInput {...props} disabled focusRequest={1} />);
    expect(document.activeElement).toBe(trigger);
    view.rerender(<ComposerInput {...props} disabled={false} focusRequest={1} />);
    expect(document.activeElement).toBe(input);
    expect(selection.anchorNode).toBe(input);
    expect(selection.anchorOffset).toBe(input.childNodes.length);
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("touch composer preserves focus outside the editor on mount and session switches", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  window.matchMedia = () => ({ matches: true }) as ReturnType<typeof window.matchMedia>;
  const { render, cleanup } = await import("@testing-library/react/pure");
  try {
    const trigger = window.document.createElement("button");
    window.document.body.append(trigger);
    trigger.focus();
    const props = {
      value: "Draft",
      onChange: () => {},
      onSubmit: () => {},
      disabled: false,
      placeholder: "Message",
    };
    const view = render(<ComposerInput {...props} disabled />);
    expect(window.document.activeElement).toBe(trigger);
    view.rerender(<ComposerInput {...props} />);
    expect(window.document.activeElement).toBe(trigger);
    view.rerender(<ComposerInput {...props} focusRequest={1} />);
    expect(window.document.activeElement).toBe(trigger);
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
