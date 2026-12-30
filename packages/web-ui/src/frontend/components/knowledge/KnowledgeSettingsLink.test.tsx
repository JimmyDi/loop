import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import { i18n } from "../../i18n/setup";
import { useSettings } from "../../state/settings-store";
import { KnowledgeSettingsLink } from "./KnowledgeSettingsLink";

test("shows one shortcut only while setup is needed and opens Knowledge directly", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const language = i18n.language;
  const status = { phase: "idle" as const, components: [], installed: false };
  try {
    await i18n.changeLanguage("zh");
    const ui = render(<KnowledgeSettingsLink />);
    expect(ui.container.textContent).toBe("");
    ui.rerender(<KnowledgeSettingsLink status={status} />);
    const link = ui.getByRole("button", { name: "前往设置启用语义检索" });
    const indicator = () => link.querySelector('svg[aria-hidden="true"]');
    expect(indicator()).toBeTruthy();
    fireEvent.click(indicator()!);
    expect(useSettings.getState().section).toBe("knowledge");
    for (const phase of ["installing", "paused", "error"] as const) {
      ui.rerender(<KnowledgeSettingsLink status={{ ...status, phase }} />);
      expect(link.textContent).toBe("前往设置管理检索模型");
      expect(!!indicator()).toBe(phase === "error");
    }
    ui.rerender(<KnowledgeSettingsLink status={{ ...status, installed: true }} />);
    expect(ui.container.textContent).toBe("");
  } finally {
    cleanup();
    useSettings.getState().close();
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
