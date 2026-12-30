import { expect, test } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";

import { i18n } from "../../i18n/setup";
import { useWorkspace } from "../../state/workspace-store";
import { useTheme } from "../../state/theme-store";
import { AppShell } from "../layout/AppShell";
import { SettingsPanel } from "./SettingsPanel";

const setupWorkspace = async (width: number) => {
  const window = new Window({ width });
  const mobile = width === 390;
  // happy-dom does not match the comma-separated drawer query at this width.
  const match = window.matchMedia.bind(window);
  const media = Object.assign(new window.EventTarget(), { matches: mobile });
  window.matchMedia = (query) =>
    query.includes("max-width: 767px")
      ? (media as unknown as ReturnType<typeof match>)
      : match(query);
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    EventSource: globalThis.EventSource,
  };
  class LocalSource {
    close() {}
  }
  const language = i18n.language;
  const state = useWorkspace.getState();
  const theme = useTheme.getState().theme;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });

  client.setQueryData(["projects"], []);
  client.setQueryData(["provider-settings"], { providers: [], catalog: [] });
  client.setQueryData(["archived-chats"], []);
  client.setQueryData(["general-settings"], { permissionPreset: "read-only" });
  Object.assign(globalThis, { window, document: window.document, EventSource: LocalSource });
  const { render, fireEvent, act, cleanup } = await import("@testing-library/react/pure");

  const dispose = async () => {
    await act(async () => {
      cleanup();
      client.clear();
      useWorkspace.setState(state, true);
      useTheme.setState({ theme });
      await i18n.changeLanguage(language);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  };
  await i18n.changeLanguage("en");
  const mount = () =>
    render(
      <QueryClientProvider client={client}>
        <AppShell />
      </QueryClientProvider>,
    );
  return { window, mobile, media, mount, fireEvent, act, dispose };
};

test.each([
  { clickFolder: false, dismiss: "close" },
  { clickFolder: false, dismiss: "cancel" },
  { clickFolder: true, dismiss: "close" },
  { clickFolder: true, dismiss: "cancel" },
])(
  "Settings $dismiss after narrowing returns to chat (folder click: $clickFolder)",
  async ({ clickFolder, dismiss }) => {
    const { window, media, mount, fireEvent, act, dispose } = await setupWorkspace(1200);
    try {
      const view = mount();
      const folder = view.container.querySelector<HTMLButtonElement>(".session-folder")!;
      const trigger = view.getByRole("button", { name: "Settings" });
      if (clickFolder) fireEvent.click(folder);
      expect(useWorkspace.getState().sidebar).toBe(clickFolder);
      trigger.focus();
      fireEvent.click(trigger);
      fireEvent.click(view.getByRole("menuitem", { name: "Settings" }));
      const dialog = await view.findByRole("dialog", { name: "Settings" });
      expect(useWorkspace.getState().sidebar).toBe(clickFolder);
      await act(() => {
        window.happyDOM.setInnerWidth(390);
        media.matches = true;
        media.dispatchEvent(new window.Event("change"));
      });
      expect(trigger.isConnected).toBe(false);
      expect(dialog.contains(document.activeElement)).toBe(true);
      if (dismiss === "cancel") {
        fireEvent(dialog, new window.Event("cancel", { cancelable: true }) as unknown as Event);
      } else {
        fireEvent.click(view.getByRole("button", { name: "Close" }));
      }
      expect(dialog.isConnected).toBe(false);
      expect(view.queryByRole("menu")).toBeNull();
      expect(view.container.querySelector(".sidebar-scrim")).toBeNull();
      expect(view.container.querySelector<HTMLElement>(".sidebar-container")?.inert).toBe(true);
      expect(view.container.querySelector<HTMLElement>(".app-shell-content")?.inert).toBe(false);
      expect(document.activeElement).toBe(folder);
      expect(folder.closest("[inert]")).toBeNull();
      fireEvent.click(folder);
      expect(view.container.querySelector(".sidebar-scrim")).toBeTruthy();
    } finally {
      await dispose();
    }
  },
);

test.each([390, 1200])("Settings preserves workspace state at %ipx", async (width) => {
  const { window, mobile, mount, fireEvent, act, dispose } = await setupWorkspace(width);
  try {
    useWorkspace.setState({
      sidebar: true,
      active: undefined,
      drafts: { example: "Unsent draft" },
    });
    const view = mount();
    const folder = view.container.querySelector<HTMLButtonElement>(".session-folder")!;
    const trigger = view.getByRole("button", { name: "Settings" });
    const home = view.container.querySelector<HTMLElement>(".app-shell-home")!;

    expect(view.queryByRole("button", { name: "Model settings" })).toBeNull();
    expect(view.queryByRole("combobox", { name: "Language" })).toBeNull();
    trigger.focus();
    fireEvent.click(trigger);
    expect(view.getAllByRole("menuitem")).toHaveLength(2);
    fireEvent.click(view.getByRole("menuitem", { name: i18n.t("settings") }));

    // Either viewport can be the first to load the lazy module.
    const loading = home.nextElementSibling;
    const pending = loading?.tagName !== "DIALOG";
    if (pending) {
      expect(loading?.getAttribute("role")).toBe("status");
      expect(loading?.classList.contains("sr-only")).toBe(true);
    }

    const panel = await view.findByRole("dialog", { name: "Settings" });
    if (pending) expect(loading?.isConnected).toBe(false);
    else expect(loading).toBe(panel);
    expect(panel.querySelector(".settings-feedback")).toBeNull();
    expect(view.queryByRole("link", { name: "Feedback" })).toBeNull();
    expect(view.container.querySelector(".app-shell-home")).toBe(home);
    expect(home.hidden).toBe(false);
    expect(home.hasAttribute("inert")).toBe(false);

    expect(panel.parentElement?.className).toBe("app-shell-workspace");
    expect(view.getByRole("button", { name: "Close" })).toBeTruthy();
    expect(document.activeElement).toBe(view.getByRole("tab", { name: "General" }));
    expect(view.getByRole("tab", { name: "General" }).getAttribute("aria-selected")).toBe("true");
    expect(view.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "General",
      "Models",
      "Appearance",
      "Voice",
      "Knowledge",
      "Diagnostics and logs",
      "MCPs",
      "Skills",
      "Remote access",
      "Archived chats",
    ]);
    expect(view.getByRole("tablist", { name: "Archived" })).toBeTruthy();
    expect(view.queryByRole("tab", { name: "Debug" })).toBeNull();
    expect(view.queryByRole("button", { name: "Manage" })).toBeNull();
    fireEvent.click(view.getByRole("tab", { name: "Archived chats" }));
    expect(view.getByRole("tabpanel", { name: "Archived chats" })).toBeTruthy();

    expect(view.getByText("No archived chats")).toBeTruthy();
    fireEvent.click(view.getByRole("tab", { name: "General" }));
    expect(view.getByRole("tabpanel", { name: "General" })).toBeTruthy();
    expect(view.queryByRole("group", { name: "Theme" })).toBeNull();
    const general = view.getByRole("tab", { name: "General" });
    const appearance = view.getByRole("tab", { name: "Appearance" });
    const models = view.getByRole("tab", { name: "Models" });

    fireEvent.click(appearance);
    expect(view.getByRole("tabpanel", { name: "Appearance" })).toBeTruthy();
    expect(view.queryByRole("button", { name: "Language English" })).toBeNull();
    expect(general.tabIndex).toBe(-1);
    expect(appearance.tabIndex).toBe(0);
    fireEvent.click(view.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    fireEvent.keyDown(appearance, { key: "ArrowUp" });
    expect(document.activeElement).toBe(models);
    fireEvent.keyDown(models, { key: "ArrowUp" });
    expect(document.activeElement).toBe(general);
    expect(view.getByRole("tabpanel", { name: "General" })).toBeTruthy();
    fireEvent.keyDown(general, { key: "End" });
    const diagnostics = view.getByRole("tab", { name: "Diagnostics and logs" });
    expect(document.activeElement).toBe(diagnostics);
    fireEvent.keyDown(diagnostics, { key: "ArrowUp" });
    const knowledge = view.getByRole("tab", { name: "Knowledge" });
    expect(document.activeElement).toBe(knowledge);
    expect(view.getByRole("tabpanel", { name: "Knowledge" })).toBeTruthy();
    fireEvent.keyDown(knowledge, { key: "ArrowUp" });
    const voice = view.getByRole("tab", { name: "Voice" });
    expect(document.activeElement).toBe(voice);
    fireEvent.keyDown(voice, { key: "ArrowUp" });
    expect((view.getByRole("radio", { name: "Dark" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.keyDown(knowledge, { key: "ArrowDown" });
    expect(document.activeElement).toBe(diagnostics);
    fireEvent.keyDown(diagnostics, { key: "ArrowDown" });
    expect(document.activeElement).toBe(general);
    fireEvent.keyDown(general, { key: "ArrowDown" });
    expect(document.activeElement).toBe(models);
    fireEvent.keyDown(models, { key: "ArrowDown" });
    expect(document.activeElement).toBe(appearance);
    fireEvent.keyDown(appearance, { key: "Home" });
    expect(document.activeElement).toBe(general);
    fireEvent.click(view.getByRole("button", { name: "Language English" }));
    await act(async () => fireEvent.click(view.getByRole("option", { name: "中文" })));
    expect(view.getByRole("dialog", { name: "设置" })).toBe(panel);
    expect(view.getByRole("heading", { name: "设置", level: 2 })).toBeTruthy();
    expect(view.getByRole("heading", { name: "通用", level: 3 })).toBeTruthy();
    expect(view.getByRole("heading", { name: "通用", level: 4 })).toBeTruthy();
    expect(view.getByRole("tab", { name: "通用" }).getAttribute("aria-selected")).toBe("true");
    expect(view.getByRole("tab", { name: "知识库" })).toBeTruthy();
    expect(view.getByRole("navigation", { name: "设置分类" })).toBeTruthy();
    expect(view.getByRole("tablist", { name: "归档" })).toBeTruthy();
    expect(view.getByRole("tab", { name: "已归档会话" })).toBeTruthy();
    expect(view.getByText("应用界面使用的语言")).toBeTruthy();
    expect(view.queryByText("languageDescription")).toBeNull();
    expect(view.getByRole("button", { name: "语言 中文" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(document.documentElement.lang).toBe("zh");
    fireEvent.click(view.getByRole("tab", { name: "外观" }));
    expect(view.getByRole("heading", { name: "外观" })).toBeTruthy();
    expect(view.getByRole("group", { name: "主题" })).toBeTruthy();
    expect(view.getByRole("radio", { name: "跟随系统" })).toBeTruthy();
    expect(view.getByRole("radio", { name: "浅色" })).toBeTruthy();
    expect((view.getByRole("radio", { name: "深色" }) as HTMLInputElement).checked).toBe(true);
    expect(useWorkspace.getState().drafts).toEqual({ example: "Unsent draft" });

    fireEvent(
      panel,
      new window.Event("cancel", { bubbles: false, cancelable: true }) as unknown as Event,
    );
    expect(home.hidden).toBe(false);
    expect(view.queryByRole("dialog", { name: "设置" })).toBeNull();

    expect(view.getByRole("button", { name: "设置" })).toBe(trigger);
    expect(useWorkspace.getState().sidebar).toBe(!mobile);
    expect(document.activeElement).toBe(mobile ? folder : trigger);

    if (mobile) fireEvent.click(folder);
    fireEvent.click(trigger);
    expect(view.getAllByRole("menuitem")).toHaveLength(2);
    fireEvent.click(view.getByRole("menuitem", { name: i18n.t("settings") }));

    expect(view.getByRole("tabpanel", { name: "通用" })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "关闭" }));
    expect(home.hidden).toBe(false);

    expect(document.activeElement).toBe(mobile ? folder : trigger);

    if (mobile) fireEvent.click(folder);
    fireEvent.click(trigger);
    expect(view.getAllByRole("menuitem")).toHaveLength(2);
    fireEvent.click(view.getByRole("menuitem", { name: i18n.t("settings") }));

    fireEvent.click(view.getByRole("button", { name: "语言 中文" }));
    await act(async () => fireEvent.click(view.getByRole("option", { name: "English" })));
    expect(view.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(view.getByRole("heading", { name: "General", level: 3 })).toBeTruthy();
    expect(view.getByRole("heading", { name: "General", level: 4 })).toBeTruthy();
    expect(view.getByText("Language for the app UI")).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
    fireEvent.click(view.getByRole("tab", { name: "Appearance" }));
    expect(view.getByRole("heading", { name: "Appearance" })).toBeTruthy();
    expect(view.getByRole("group", { name: "Theme" })).toBeTruthy();
    expect((view.getByRole("radio", { name: "Dark" }) as HTMLInputElement).checked).toBe(true);
    expect(useWorkspace.getState().drafts).toEqual({ example: "Unsent draft" });
    fireEvent.click(view.getByRole("button", { name: "Close" }));
    expect(view.getByRole("button", { name: "Settings" })).toBe(trigger);
  } finally {
    await dispose();
  }
});

test("Integrations Add menus keep their actions and forms within each section", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, cleanup, act } = await import("@testing-library/react/pure");
  const language = i18n.language;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(["projects"], []);
  client.setQueryData(["general-settings"], { permissionPreset: "read-only" });
  client.setQueryData(["mcp-settings"], { servers: [] });
  client.setQueryData(["skills", "personal"], { skills: [], discovering: false });
  try {
    await i18n.changeLanguage("en");
    const view = render(
      <QueryClientProvider client={client}>
        <SettingsPanel initialSection="debug" onClose={() => {}} />
      </QueryClientProvider>,
    );
    expect(view.getByRole("tabpanel", { name: "General" })).toBeTruthy();
    expect(view.queryByRole("tab", { name: "Plugins" })).toBeNull();
    fireEvent.click(view.getByRole("tab", { name: "MCPs" }));
    expect(view.getByRole("tabpanel", { name: "MCPs" })).toBeTruthy();
    expect(view.getByRole("heading", { name: "MCPs" })).toBeTruthy();
    expect(view.queryByRole("tablist", { name: "Plugins" })).toBeNull();
    const menuLabels = [
      "Add MCP server",
      "Create skill",
      "Install from GitHub",
      "Add local folder",
    ];
    fireEvent.click(view.getByRole("button", { name: "Add" }));
    expect(view.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Add MCP server",
    ]);
    fireEvent.keyDown(view.getByRole("menuitem", { name: "Add MCP server" }), { key: "Escape" });
    fireEvent.click(view.getByRole("tab", { name: "Skills" }));
    expect(view.getByRole("heading", { name: "Skills" })).toBeTruthy();
    for (const name of menuLabels.slice(1)) {
      fireEvent.click(view.getByRole("button", { name: "Add" }));
      expect(view.queryByRole("menuitem", { name: "Add MCP server" })).toBeNull();
      expect(view.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(
        menuLabels.slice(1),
      );
      fireEvent.click(view.getByRole("menuitem", { name }));
      expect(view.getByRole("tab", { name: "Skills" }).getAttribute("aria-selected")).toBe("true");
      expect(view.getByRole("heading", { name })).toBeTruthy();
      await act(async () => fireEvent.click(view.getByRole("button", { name: /Cancel/ })));
    }
    fireEvent.click(view.getByRole("tab", { name: "MCPs" }));
    fireEvent.click(view.getByRole("button", { name: "Add" }));
    fireEvent.click(view.getByRole("menuitem", { name: "Add MCP server" }));
    expect(view.getByRole("tab", { name: "MCPs" }).getAttribute("aria-selected")).toBe("true");
    expect(view.getByLabelText("Command to launch")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: /Back/ }));
    fireEvent.click(view.getByRole("tab", { name: "Skills" }));
    fireEvent.click(view.getByRole("tab", { name: "MCPs" }));
    expect(view.queryByLabelText("Command to launch")).toBeNull();
  } finally {
    await act(async () => {
      cleanup();
      client.clear();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await i18n.changeLanguage(language);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
