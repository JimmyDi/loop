// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from "@testing-library/react/pure";
import { afterEach, expect, test, vi } from "vitest";

import "../../i18n/setup";
import { forgetBrowserTab, recordBrowserPage } from "../../lib/browser-history";
import { BrowserSearch } from "./BrowserSearch";

afterEach(() => {
  cleanup();
  forgetBrowserTab("previous");
  localStorage.clear();
});

test("address editing survives page updates, restores on Escape and confirms a history match locally", () => {
  recordBrowserPage("previous", "https://example.org/guide", "Reference Manual");
  const navigate = vi.fn();
  const field = (address: string) => (
    <BrowserSearch address={address} visible onNavigate={navigate} />
  );
  const ui = render(field("https://example.org/"));
  const input = ui.getByRole("combobox", { name: "Search or enter a URL" }) as HTMLInputElement;
  input.focus();
  expect(input.selectionEnd).toBe(input.value.length);
  expect(ui.queryByRole("listbox")).toBeNull();
  fireEvent.change(input, { target: { value: "manual" } });
  ui.rerender(field("https://example.org/next"));
  expect(input.value).toBe("manual");
  expect(ui.getByRole("option", { selected: true }).textContent).toContain("Reference Manual");
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input.value).toBe("https://example.org/next");
  expect(navigate).not.toHaveBeenCalled();
  input.focus();
  fireEvent.change(input, { target: { value: "manual" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(navigate).toHaveBeenCalledExactlyOnceWith(new URL("https://example.org/guide"));
  expect(ui.queryByRole("listbox")).toBeNull();
});

test("explicit addresses take precedence and unmatched text searches Google only after Enter", () => {
  recordBrowserPage("previous", "https://example.org/guide", "Reference Manual");
  const navigate = vi.fn();
  const ui = render(
    <BrowserSearch address="https://example.org/old" visible onNavigate={navigate} />,
  );
  const input = ui.getByRole("combobox");
  for (const [value, expected] of [
    ["example.org", "https://example.org/"],
    ["中文 C++", "https://www.google.com/search?q=%E4%B8%AD%E6%96%87+C%2B%2B"],
  ]) {
    input.focus();
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(navigate).toHaveBeenCalledExactlyOnceWith(new URL(expected));
    navigate.mockClear();
  }
  input.focus();
  fireEvent.change(input, { target: { value: "file:///sample" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(ui.getByRole("alert")).toBeTruthy();
  expect(navigate).not.toHaveBeenCalled();
});
