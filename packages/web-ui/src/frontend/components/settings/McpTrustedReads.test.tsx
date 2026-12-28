import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import "../../i18n/setup";
import { McpTrustedReads } from "./McpTrustedReads";

test("saved read-only tools remain removable when the server is offline", () => {
  const html = renderToStaticMarkup(
    <McpTrustedReads names={[]} selected={["inspect"]} onChange={() => {}} />,
  );
  expect(html).toContain("inspect");
  expect(html).toContain("checked");
  expect(
    renderToStaticMarkup(<McpTrustedReads names={[]} selected={[]} onChange={() => {}} />),
  ).toBe("");
});

test("tools declaring changes cannot be marked as read-only", () => {
  const html = renderToStaticMarkup(
    <McpTrustedReads
      names={["change"]}
      selected={[]}
      onChange={() => {}}
      details={[{ name: "change", parameters: [], declaresWrite: true }]}
    />,
  );
  expect(html).toContain("disabled");
  expect(html).toContain("may change external state");
});
