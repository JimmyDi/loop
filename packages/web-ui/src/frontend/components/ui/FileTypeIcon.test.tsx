import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { FileTypeIcon } from "./FileTypeIcon";

test("renders decorative glyphs for different file types", () => {
  const image = renderToStaticMarkup(<FileTypeIcon type="image" />);
  const document = renderToStaticMarkup(<FileTypeIcon type="document" />);
  expect(image).toContain('aria-hidden="true"');
  expect(image).toContain('data-type="image"');
  expect(document).toContain('data-type="document"');
  expect(image.match(/<path [^>]+>/)?.[0]).not.toBe(document.match(/<path [^>]+>/)?.[0]);
});
