import { expect, test } from "vitest";
import { Window } from "happy-dom";

import { i18n } from "../../i18n/setup";
import { ChatAttachments } from "./ChatAttachments";

test("attachments preview images, allow removal and disable interaction while sending", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { render, fireEvent, cleanup } = await import("@testing-library/react/pure");
  const language = i18n.language;
  const images = [
    { type: "image" as const, mimeType: "image/png", data: "AAAA", name: "cover.png" },
  ];
  let removed = -1;
  let removedFile = -1;
  let removedArtifact = -1;
  const files = [{ name: "example.ts", text: "<script>example</script>" }];
  try {
    await i18n.changeLanguage("en");
    const view = render(
      <ChatAttachments
        images={images}
        files={files}
        artifacts={[{ sessionId: "source", artifactId: "quiz", name: "quiz.pdf" }]}
        draft={{
          remove: (index) => {
            removed = index;
          },
          removeFile: (index) => {
            removedFile = index;
          },
          removeArtifact: (index) => {
            removedArtifact = index;
          },
        }}
      />,
    );
    expect(view.getByTitle("cover.png").textContent).toBe("cover.png");
    fireEvent.click(view.getByTitle("cover.png"));
    expect(view.getByRole("link", { name: "quiz.pdf" }).className).toBe("chat-attachment-label");
    expect(
      view.getByRole("link", { name: "quiz.pdf" }).querySelector("svg")?.getAttribute("data-type"),
    ).toBe("pdf");
    fireEvent.click(view.getByRole("button", { name: "Remove file quiz.pdf" }));
    expect(removedArtifact).toBe(0);
    expect(view.getByRole("img", { name: "Image attachment 1" }).getAttribute("src")).toBe(
      "data:image/png;base64,AAAA",
    );
    fireEvent.click(view.getByRole("button", { name: "Remove image 1" }));
    expect(removed).toBe(0);
    expect(view.getByTitle("example.ts").textContent).toBe("example.ts");
    expect(view.container.querySelector("pre")?.textContent).toBe(files[0]!.text);
    expect(view.container.querySelector("script")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Remove file example.ts" }));
    expect(removedFile).toBe(0);
    view.rerender(
      <ChatAttachments
        images={images}
        files={files}
        draft={{ remove: () => {}, removeFile: () => {}, removeArtifact: () => {} }}
        disabled
      />,
    );
    expect(
      (view.getByRole("button", { name: "Remove image 1" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (view.getByRole("button", { name: "Remove file example.ts" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    view.rerender(<ChatAttachments images={[]} files={[]} />);
    expect(view.container.firstChild).toBeNull();
  } finally {
    cleanup();
    await i18n.changeLanguage(language);
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});
