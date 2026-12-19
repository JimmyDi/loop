import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import "../../i18n/setup";
import { FileWrapToggle } from "./FileWrapToggle";

test("labels the wrap control and exposes its state for the associated preview", () => {
  const html = renderToStaticMarkup(
    <FileWrapToggle previewId="preview" wrap={false} onToggle={() => {}} />,
  );
  expect(html).toContain('aria-label="Wrap lines"');
  expect(html).toContain('aria-controls="preview"');
  expect(html).toContain('aria-pressed="false"');
});
