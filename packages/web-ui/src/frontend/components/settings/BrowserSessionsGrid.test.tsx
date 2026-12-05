// @vitest-environment happy-dom
import { cleanup, fireEvent, render, within } from "@testing-library/react/pure";
import { expect, test, vi } from "vitest";

import type { HeadlessBrowserSession } from "../../../shared/browser-settings";
import { i18n } from "../../i18n/setup";
import { BrowserSessionsGrid } from "./BrowserSessionsGrid";

test("presents session columns and icon actions with accessible names and hover labels", async () => {
  const language = i18n.language;
  const takeControl = vi.fn();
  const close = vi.fn();
  const openMessage = vi.fn();
  const session: HeadlessBrowserSession = {
    id: "example",
    workspaceId: null,
    title: "Example chat",
    prompt: "Open the example page",
    promptMessageIndex: 4,
    status: "idle",
    tabs: 1,
    closesAt: 296_000,
  };
  try {
    await i18n.changeLanguage("en");
    const view = render(
      <>
        <h2 id="sessions">Browser sessions</h2>
        <BrowserSessionsGrid
          labelId="sessions"
          sessions={[
            session,
            {
              ...session,
              id: "starting",
              title: "Starting chat",
              prompt: undefined,
              promptMessageIndex: undefined,
              tabs: 0,
              status: "starting",
            },
          ]}
          now={1_000}
          busy={false}
          openMessage={openMessage}
          takeControl={takeControl}
          close={close}
        />
      </>,
    );
    const table = view.getByRole("table", { name: "Browser sessions" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["User message", "Tabs", "Status", "Actions"]);
    const row = within(table).getByRole("row", { name: /Open the example page/ });
    expect(within(row).getByTitle("Open the example page")).toBeTruthy();
    expect(within(row).getByRole("cell", { name: "Closes in 4:55" })).toBeTruthy();
    for (const button of within(row).getAllByRole("button")) {
      expect(button.querySelector("svg")).toBeTruthy();
      expect(button.nextElementSibling?.textContent).toBe(button.getAttribute("aria-label"));
    }
    expect(within(row).queryByRole("button", { name: "Open chat" })).toBeNull();
    const link = within(row).getByRole("link", { name: "Open the example page" });
    fireEvent.click(link);
    fireEvent.click(within(row).getByRole("button", { name: "Take control" }));
    fireEvent.click(within(row).getByRole("button", { name: "Close session" }));
    fireEvent.click(within(row).getByRole("button", { name: "Clear this session’s site data" }));
    expect(openMessage).toHaveBeenCalledWith(session);
    expect(takeControl).toHaveBeenCalledWith(session);
    expect(close.mock.calls).toEqual([
      [session, false],
      [session, true],
    ]);
    const starting = within(table).getByRole("row", { name: /Starting chat/ });
    expect(
      within(starting).getByRole("button", { name: "Take control" }).hasAttribute("disabled"),
    ).toBe(true);
  } finally {
    cleanup();
    await i18n.changeLanguage(language);
  }
});
