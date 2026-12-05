// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import "../../i18n/setup";
import { MapOpenButton } from "./MapOpenButton";

afterEach(cleanup);

test("opens a completed map using an accessible icon button", () => {
  const open = vi.fn();
  const ui = render(<MapOpenButton disabled onClick={open} />);
  const button = ui.getByRole("button", { name: "Open map in side panel" });
  fireEvent.click(button);
  expect(open).not.toHaveBeenCalled();
  ui.rerender(<MapOpenButton disabled={false} onClick={open} />);
  fireEvent.click(button);
  expect(open).toHaveBeenCalledOnce();
});
