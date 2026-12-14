import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { PasswordInput } from "./PasswordInput";

test("switches between a masked value and plain text without submitting the form", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const submit = vi.fn((event) => event.preventDefault());

  try {
    const view = render(
      <form onSubmit={submit}>
        <PasswordInput aria-label="Example key" defaultValue="example-value" />
        <PasswordInput aria-label="Second key" />
      </form>,
    );
    const first = view.getByLabelText("Example key") as HTMLInputElement;
    const second = view.getByLabelText("Second key") as HTMLInputElement;
    const show = view.getAllByRole("button", { name: "Show password" })[0]!;
    const eye = show.querySelector("svg")?.innerHTML;
    expect(eye).toBeTruthy();
    expect(first.type).toBe("password");
    expect(show.getAttribute("aria-controls")).toBe(first.id);

    fireEvent.click(show);
    const hide = view.getByRole("button", { name: "Hide password" });
    expect(hide.querySelector("svg")?.innerHTML).not.toBe(eye);
    expect(first.type).toBe("text");
    expect(first.value).toBe("example-value");
    expect(second.type).toBe("password");

    fireEvent.click(hide);
    expect(first.type).toBe("password");
    expect(first.value).toBe("example-value");
    expect(show.querySelector("svg")?.innerHTML).toBe(eye);
    expect(submit).not.toHaveBeenCalled();
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
