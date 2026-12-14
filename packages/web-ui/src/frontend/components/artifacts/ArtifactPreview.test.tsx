import { Window } from "happy-dom";
import { expect, test } from "vitest";

import "../../i18n/setup";
import { ArtifactPreview } from "./ArtifactPreview";

test("renders media with a download link", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, render } = await import("@testing-library/react/pure");
  try {
    const ui = render(
      <ArtifactPreview preview={{ sessionId: "source", artifactId: "video", name: "quiz.mp4" }} />,
    );
    expect(ui.container.querySelector("video")?.getAttribute("src")).toBe(
      "/api/sessions/source/artifacts/video?preview=1",
    );
    expect(ui.getByRole("link", { name: "Download" }).getAttribute("href")).toBe(
      "/api/sessions/source/artifacts/video",
    );
  } finally {
    cleanup();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
