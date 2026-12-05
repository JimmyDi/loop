import { ComposerInput } from "./ComposerInput";
import { expect, test, vi } from "vitest";
import { Window } from "happy-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { i18n } from "../../i18n/setup";
import { ComposerSkills } from "./ComposerSkills";
import { useWorkspace } from "../../state/workspace-store";

const skill = {
  id: "a".repeat(24),
  name: "example",
  handle: "example-" + "a".repeat(24),
  description: "Review source",
  path: "skills/example/SKILL.md",
  enabled: true,
  modelInvocable: true,
  managed: true,
  scope: "personal" as const,
  source: { kind: "created" as const },
  content: "Review the source.",
};

test("ComposerSkills interaction preserves the skill workflow", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    Element: globalThis.Element,
    fetch: globalThis.fetch,
  };
  Object.assign(globalThis, { window, document: window.document, Element: window.Element });
  const { render, fireEvent, cleanup, act, waitFor } = await import("@testing-library/react/pure");
  const original = useWorkspace.getState();
  const language = i18n.language;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  try {
    await i18n.changeLanguage("en");
    useWorkspace.setState({ skills: {} });
    client.setQueryData(["skills", "project"], { skills: [skill], discovering: false });
    const submit = vi.fn();
    const Example = () => {
      const text = useWorkspace((state) => state.drafts.session ?? "");
      return (
        <form>
          <ComposerInput
            sessionId="session"
            value={text}
            onChange={(value, following) =>
              useWorkspace.getState().draft("session", value, following)
            }
            onSubmit={submit}
            disabled={false}
            placeholder="Message"
          />
          <ComposerSkills sessionId="session" workspaceId="project" text={text} disabled={false} />
        </form>
      );
    };
    const view = render(
      <QueryClientProvider client={client}>
        <Example />
      </QueryClientProvider>,
    );
    const editor = () => view.getAllByRole("textbox").at(-1)!;
    const draft = (value: string, caret: number) => {
      editor().textContent = value;
      editor().focus();
      document.getSelection()!.collapse(editor().firstChild!, caret);
      fireEvent.input(editor());
      fireEvent(document, new window.Event("selectionchange") as unknown as Event);
    };
    draft("你好 $example 天气很好", "你好 $ex".length);
    expect(view.getByRole("listbox")).toBeTruthy();
    draft("你好 $example 天气很好", "你好 $example 天气".length);
    expect(view.queryByRole("listbox")).toBeNull();
    draft("你好 $example 天气很好", "你好 $".length);
    expect(view.getByRole("listbox")).toBeTruthy();
    fireEvent.compositionStart(editor());
    expect(view.queryByRole("listbox")).toBeNull();
    fireEvent.compositionEnd(editor());
    expect(view.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(editor(), { key: "Enter" });
    expect(submit).not.toHaveBeenCalled();
    const area = editor().parentElement!;
    expect([...area.children].map((node) => node.textContent)).toEqual([
      "你好 ",
      "example",
      " 天气很好",
    ]);
    expect(document.activeElement).toBe(editor());
    expect(document.getSelection()!.anchorOffset).toBe(0);
    expect(useWorkspace.getState().skills.session?.[0]).toMatchObject({ id: skill.id, offset: 3 });
    await act(async () => {});
    expect(view.container.querySelector(".composer-skill-pill")).toBeNull();
    client.setQueryData(["skills", "project"], {
      skills: [skill, { ...skill, id: "b".repeat(24), name: "other" }],
      discovering: false,
    });
    draft(" 中间 $other 后面", " 中间 $oth".length);
    await waitFor(() => expect(view.getByRole("option").textContent).toContain("other"));
    fireEvent.click(view.getByRole("option"));
    expect([...area.children].map((node) => node.textContent)).toEqual([
      "你好 ",
      "example",
      " 中间 ",
      "other",
      " 后面",
    ]);
    const [first] = view.getAllByRole("textbox");
    first!.textContent = "新的前缀 ";
    fireEvent.input(first!);
    expect([...area.children].map((node) => node.textContent)).toEqual([
      "新的前缀 ",
      "example",
      " 中间 ",
      "other",
      " 后面",
    ]);
    expect(document.activeElement).toBe(editor());
    draft("Please $ex", "Please $ex".length);
    client.setQueryData(["skills", "project"], { skills: [], discovering: true });
    await waitFor(() => expect(view.getByText("Finding skills…")).toBeTruthy());
    expect(view.queryByText("No skills yet")).toBeNull();
    client.setQueryData(["skills", "project"], { skills: [], discovering: false });
    await waitFor(() => expect(view.getByText("No skills yet")).toBeTruthy());
    expect(view.getByText("Add skills to get started.")).toBeTruthy();
    expect(view.queryByText("No matching skills")).toBeNull();
    fireEvent.keyDown(editor(), { key: "Enter" });
    expect(submit).not.toHaveBeenCalled();
    expect(useWorkspace.getState().skills.session).toHaveLength(2);
    client.setQueryData(["skills", "project"], {
      skills: [{ ...skill, enabled: false }],
      discovering: false,
    });
    await waitFor(() => expect(view.getByText("No enabled skills")).toBeTruthy());
    client.setQueryData(["skills", "project"], {
      skills: [{ ...skill, name: "other", description: "Other workflow" }],
      discovering: false,
    });
    await waitFor(() => expect(view.getByText("No matching skills")).toBeTruthy());
    expect(view.getByText(/Try another name/)).toBeTruthy();
    client.setQueryData(["skills", "project"], {
      skills: [],
      discovering: false,
      error: "Synthetic discovery error",
    });
    await waitFor(() =>
      expect(view.getByRole("alert").textContent).toContain("Synthetic discovery error"),
    );
    expect(view.queryByText("No skills yet")).toBeNull();
    expect(view.queryByText("No matching skills")).toBeNull();
    fireEvent.keyDown(editor(), { key: "Escape" });
    expect(view.queryByRole("listbox")).toBeNull();
  } finally {
    cleanup();
    useWorkspace.setState(original, true);
    client.clear();
    await i18n.changeLanguage(language);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
