import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ComposerTextSegment } from "./ComposerTextSegment";

test("publishes a segment's draft offset on the editable surface", () => {
  expect(
    renderToStaticMarkup(
      <ComposerTextSegment
        text="tail"
        offset={4}
        primary
        disabled={false}
        empty={false}
        placeholder="Message"
        onChange={() => {}}
        onSubmit={() => {}}
        onNavigate={() => false}
        onPaste={() => {}}
      />,
    ),
  ).toContain('data-draft-offset="4"');
});
