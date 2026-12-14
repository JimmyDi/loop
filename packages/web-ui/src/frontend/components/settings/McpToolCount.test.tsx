// @vitest-environment happy-dom
import { cleanup, fireEvent, render, within } from "@testing-library/react/pure";
import { afterEach, expect, test } from "vitest";

import { i18n } from "../../i18n/setup";
import { McpToolCount } from "./McpToolCount";

afterEach(cleanup);

test("keyboard focus shows the current tool names and Escape closes the panel", async () => {
  await i18n.changeLanguage("en");
  const view = render(<McpToolCount count={2} names={["list_media", "read_metadata"]} />);
  const count = view.getByRole("button", { name: "2 tools" });
  expect(view.queryByRole("region")).toBeNull();
  fireEvent.focus(count);
  const panel = view.getByRole("region", { name: "Available tools" });
  expect(count.getAttribute("aria-controls")).toBe(panel.id);
  expect(
    within(panel)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual(["list_media", "read_metadata"]);

  view.rerender(
    <McpToolCount
      count={1}
      names={["list_media"]}
      details={[
        {
          name: "list_media",
          parameters: [{ name: "limit", types: ["integer"], required: false }],
        },
      ]}
    />,
  );
  expect(within(panel).getAllByRole("listitem")).toHaveLength(1);
  const tool = within(panel).getByRole("button", { name: "list_media" });
  fireEvent.keyDown(count, { key: "Tab" });
  expect(document.activeElement).toBe(tool);
  fireEvent.keyDown(tool, { key: "Escape" });
  expect(document.activeElement).toBe(count);
  expect(view.queryByRole("region")).toBeNull();

  view.rerender(<McpToolCount count={0} names={[]} />);
  expect(view.getByText("0 tools")).toBeTruthy();
  expect(view.queryByRole("button")).toBeNull();
});
