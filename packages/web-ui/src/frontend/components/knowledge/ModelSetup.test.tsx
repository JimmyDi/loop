import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";
import { i18n } from "../../i18n/setup";
import { ModelSetup } from "./ModelSetup";

test("asks before installing, reports progress and supports pause, resume and repair", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const language = i18n.language;
  const manage = vi.fn();
  const status = {
    phase: "idle" as const,
    installed: false,
    components: [
      { role: "embedding" as const, name: "Encoder", bytes: 1000000 },
      { role: "reranking" as const, name: "Ranker", bytes: 2000000 },
    ],
  };
  try {
    await i18n.changeLanguage("en");
    const ui = render(<ModelSetup status={status} manage={manage} />);
    const click = (name: string) => fireEvent.click(ui.getByRole("button", { name }));
    click("Set up models · 3 MB");
    expect(ui.getByText(/Reranking · Ranker/)).toBeDefined();
    expect(manage).not.toHaveBeenCalled();
    click("Download and install");
    ui.rerender(
      <ModelSetup
        manage={manage}
        status={{
          ...status,
          phase: "installing",
          progress: { current: "model", received: 1000000, total: 3000000 },
        }}
      />,
    );
    expect(ui.getByRole("status").textContent).toContain("1 MB / 3 MB");
    click("Pause");
    ui.rerender(<ModelSetup manage={manage} status={{ ...status, phase: "paused" }} />);
    click("Resume download");
    ui.rerender(
      <ModelSetup
        manage={manage}
        status={{ ...status, phase: "error", error: "assets_unavailable" }}
      />,
    );
    expect(ui.getByRole("alert").textContent).toContain("unavailable");
    click("Retry setup");
    ui.rerender(<ModelSetup manage={manage} status={{ ...status, installed: true }} />);
    click("Manage models");
    click("Repair installation");
    expect(manage.mock.calls.flat()).toEqual([
      "installModels",
      "pauseModels",
      "installModels",
      "installModels",
      "installModels",
    ]);
  } finally {
    cleanup();
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
