// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";

import { submissionStatus } from "./submission-check";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

test("binds the action to the current control and rejects an existing receipt", () => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 80, 20));
  document.body.innerHTML =
    "<span></span><strong></strong><textarea></textarea><button></button><output></output>";
  const account = document.querySelector("span")!;
  const target = document.querySelector("strong")!;
  const editor = document.querySelector("textarea")!;
  const receipt = document.querySelector("output")!;
  account.innerText = "Demo";
  target.innerText = "Group";
  editor.value = "long text".repeat(30);
  receipt.innerText = "";
  const check = {
    account: "Demo",
    target: "Group",
    content: editor.value,
    checks: {
      account: "span",
      target: "strong",
      editor: "textarea",
      control: "button",
      receipt: "output",
    },
  };
  expect(submissionStatus(check, document.querySelector("button"))).toBe("ready");
  expect(submissionStatus(check, editor)).toBe("control");
  editor.value += "!";
  expect(submissionStatus(check)).toBe("draft");
  editor.value = check.content;
  receipt.innerText = check.content;
  expect(submissionStatus(check)).toBe("duplicate");
  editor.value = "";
  expect(submissionStatus(check)).toBe("delivered");
  target.innerText = "Other";
  expect(submissionStatus(check)).toBe("target");
});
