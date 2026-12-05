// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from "@testing-library/react/pure";
import { afterEach, expect, test, vi } from "vitest";

import { IconActionButton } from "./IconActionButton";

afterEach(cleanup);

test("uses the action label for the icon and tooltip", () => {
  const onClick = vi.fn();
  const view = render(
    <IconActionButton label="Open" icon="M2 2h20" tooltipPlacement="bottom" onClick={onClick} />,
  );
  const button = view.getByRole("button", { name: "Open" });
  expect(view.getByText("Open").getAttribute("aria-hidden")).toBe("true");
  expect(button.parentElement?.dataset.tooltipPlacement).toBe("bottom");
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
});
