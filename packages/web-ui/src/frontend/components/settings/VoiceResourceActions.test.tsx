import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { i18n } from "../../i18n/setup";
import { resourceActionIcons } from "./resource-action-icons";
import type { VoiceResourceActionsProps } from "./voice-resource-actions-types";
import { VoiceResourceActions } from "./VoiceResourceActions";

test.each([
  [false, false, "Download"],
  [true, false, "Download"],
  [false, true, "Download"],
  [true, true, "Uninstall"],
] as const)("installation %s and synthesis %s show %s", (installed, ttsInstalled, label) => {
  const props = {
    status: {
      supported: true,
      installed,
      ttsInstalled,
      localManagement: true,
      engineAvailable: true,
      phase: "idle" as const,
    },
    profile: "input" as const,
    disabled: false,
    pending: false,
    active: false,
    loaded: true,
    execute: vi.fn(async () => {}),
  };
  const html = renderToStaticMarkup(<VoiceResourceActions {...props} />);
  const complete = installed && ttsInstalled;
  expect(html.match(/<button/g)).toHaveLength(complete ? 2 : 1);
  expect(html.includes('aria-label="' + i18n.t("voice.repair") + '"')).toBe(complete);
  expect(html).toContain('aria-label="' + label + '"');
  expect(html).not.toContain("disabled");
  expect(renderToStaticMarkup(<VoiceResourceActions {...props} active />)).toContain("disabled");
});

test("icon actions retain accessible names and titles and dispatch the selected profile", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const execute = vi.fn(async () => {});
  const props: VoiceResourceActionsProps = {
    status: {
      supported: true,
      installed: true,
      ttsInstalled: true,
      localManagement: true,
      engineAvailable: true,
      updateAvailable: true,
      phase: "idle",
    },
    profile: "input",
    disabled: false,
    pending: false,
    active: false,
    loaded: true,
    execute,
  };
  const { render, cleanup, fireEvent } = await import("@testing-library/react/pure");
  try {
    const view = render(<VoiceResourceActions {...props} />);
    for (const [label, action, profile] of [
      ["repair", "install", "conversation"],
      ["uninstall", "uninstall", "input"],
    ] as const) {
      const name = i18n.t("voice." + label);
      const button = view.getByRole("button", { name });
      expect(button.title).toBe(name);
      expect(button.parentElement?.title).toBe(name);
      expect(button.textContent).toBe("");
      expect(button.classList.contains("icon")).toBe(true);
      expect(button.querySelector('svg[aria-hidden="true"] path')?.getAttribute("d")).toBe(
        resourceActionIcons[label],
      );
      fireEvent.click(button);
      expect(execute).toHaveBeenLastCalledWith({ action, profile });
    }
    const repair = { name: i18n.t("voice.repair") };
    view.rerender(<VoiceResourceActions {...props} pending />);
    expect(view.getByRole("button", repair).hasAttribute("disabled")).toBe(true);
    view.rerender(
      <VoiceResourceActions {...props} status={{ ...props.status!, engineAvailable: false }} />,
    );
    expect(view.getByRole("button", repair).hasAttribute("disabled")).toBe(true);
    expect(
      view.getByRole("button", { name: i18n.t("voice.uninstall") }).hasAttribute("disabled"),
    ).toBe(false);
    const failed = {
      ...props.status!,
      installed: false,
      phase: "error" as const,
      error: "download_timeout",
    };
    view.rerender(<VoiceResourceActions {...props} status={failed} />);
    const retry = view.getByRole("button", { name: i18n.t("voice.retry") });
    expect(view.queryByRole("button", { name: i18n.t("voice.install") })).toBeNull();
    fireEvent.click(retry);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(execute).toHaveBeenLastCalledWith({ action: "install", profile: "conversation" });
    view.rerender(<VoiceResourceActions {...props} active />);
    expect(view.queryByRole("button", repair)).toBeNull();
    const cancel = view.getByRole("button", { name: i18n.t("voice.cancel") });
    expect((cancel as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(cancel);
    expect(execute).toHaveBeenLastCalledWith({ action: "cancel", profile: "input" });
    view.rerender(<VoiceResourceActions {...props} active pending />);
    expect((cancel as HTMLButtonElement).disabled).toBe(true);
    view.rerender(<VoiceResourceActions {...props} active cancellable={false} />);
    expect(view.queryByRole("button", { name: i18n.t("voice.cancel") })).toBeNull();
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("paused installation disables Download and exposes a separate Resume icon", () => {
  const html = renderToStaticMarkup(
    <VoiceResourceActions
      status={{
        supported: true,
        installed: true,
        ttsInstalled: true,
        localManagement: true,
        engineAvailable: true,
        phase: "paused",
      }}
      profile="conversation"
      disabled={false}
      pending={false}
      active={false}
      loaded
      execute={vi.fn(async () => {})}
    />,
  );
  expect(html.match(/<button[^>]*aria-label="Download"[^>]*>/)?.[0]).toContain("disabled");
  expect(html).not.toContain(i18n.t("voice.repair"));
  const resume = html.match(/<button[^>]*aria-label="Resume installation"[^>]*>/)?.[0];
  expect(resume).toBeDefined();
  expect(resume).not.toContain("disabled");
});
