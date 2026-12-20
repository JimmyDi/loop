import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { ProjectFileView } from "./ProjectFileView";

test("shows a readable status for oversized files and a scoped URL for image previews", () => {
  const client = new QueryClient();
  client.setQueryData(["project-file-preview", "example", "large.txt", 0], { kind: "too-large" });
  client.setQueryData(["project-file-preview", "example", "src/icon #.png", 0], { kind: "image" });
  client.setQueryData(["project-file-preview", "example", "sound.m4a", 0], { kind: "audio" });
  client.setQueryData(["project-file-preview", "example", "a clip.mp4", 0], { kind: "video" });
  const preview = (path: string) =>
    renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ProjectFileView sessionId="example" path={path} visible />
      </QueryClientProvider>,
    );
  expect(preview("large.txt")).toContain("This file is too large to preview.");
  expect(preview("src/icon #.png")).toContain(
    "/api/sessions/example/project-files/image?path=src%2Ficon+%23.png",
  );
  expect(preview("sound.m4a")).toContain(
    '<audio controls="" preload="metadata" src="/api/sessions/example/project-files/media?path=sound.m4a"',
  );
  expect(preview("a clip.mp4")).toContain(
    '<video controls="" playsInline="" preload="metadata" src="/api/sessions/example/project-files/media?path=a+clip.mp4"',
  );
  client.clear();
});

test("highlights JSON source and navigates preview pages without executing markup", async () => {
  const window = new Window();
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    fetch: globalThis.fetch,
  };
  const first = { kind: "text", text: '{"text":"<script>example</script>",', nextOffset: 48 };
  const last = { kind: "text", text: '"number":42}' };
  const get = vi.fn(async (url: string) => Response.json(url.includes("offset=48") ? last : first));
  Object.assign(globalThis, { window, document: window.document, fetch: get });
  const { cleanup, fireEvent, render, waitFor } = await import("@testing-library/react/pure");
  const client = new QueryClient();
  try {
    const ui = render(
      <QueryClientProvider client={client}>
        <ProjectFileView sessionId="example" path="sample.json" visible />
      </QueryClientProvider>,
    );
    await ui.findByText("Page 1");
    await waitFor(() =>
      expect(ui.container.querySelector(".hljs-attr")?.textContent).toBe('"text"'),
    );
    expect(ui.container.querySelector("code")?.textContent).toBe(first.text);
    expect(ui.container.querySelector("script")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Next page" }));
    await ui.findByText("Page 2");
    expect(get.mock.calls.map(([url]) => url)).toContain(
      "/api/sessions/example/project-files/preview?path=sample.json&offset=48",
    );
    expect(ui.container.querySelector(".hljs-number")?.textContent).toBe("42");
    expect(ui.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(ui.getByRole("button", { name: "Previous page" }));
    expect(await ui.findByText("Page 1")).toBeTruthy();
  } finally {
    cleanup();
    client.clear();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("pauses a playing preview when hidden and reports native playback errors", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, fireEvent, render } = await import("@testing-library/react/pure");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(["project-file-preview", "example", "clip.mp4", 0], { kind: "video" });
  try {
    const preview = (visible: boolean) => (
      <QueryClientProvider client={client}>
        <ProjectFileView sessionId="example" path="clip.mp4" visible={visible} />
      </QueryClientProvider>
    );
    const ui = render(preview(true));
    const video = ui.container.querySelector("video")!;
    const pause = vi.fn();
    Object.defineProperty(video, "paused", { value: false });
    video.pause = pause;
    ui.rerender(preview(false));
    expect(pause).toHaveBeenCalledOnce();
    ui.rerender(preview(true));
    fireEvent.error(video);
    expect(ui.getByRole("alert").textContent).toBe("This audio or video could not be played here.");
  } finally {
    cleanup();
    client.clear();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("scrolls to and marks a linked line after the preview loads", async () => {
  const window = new Window();
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document: window.document });
  const { cleanup, render } = await import("@testing-library/react/pure");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(["project-file-preview", "example", { link: "target" }, 0], {
    kind: "text",
    text: "row\n".repeat(80),
  });
  try {
    const ui = render(
      <QueryClientProvider client={client}>
        <div>
          <ProjectFileView
            sessionId="example"
            path="file.txt"
            link="target"
            navigation={{ line: 50 }}
            visible
          />
        </div>
      </QueryClientProvider>,
    );
    expect(ui.container.querySelector(".linked-file-line")).toBeTruthy();
    expect(ui.container.querySelector("pre")?.parentElement?.scrollTop).toBeGreaterThan(0);
  } finally {
    cleanup();
    client.clear();
    Object.assign(globalThis, previous);
    await window.happyDOM.close();
  }
});

test("highlights large linked Markdown and displays unknown formats without a warning", async () => {
  const window = new Window();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { act, cleanup, render, waitFor } = await import("@testing-library/react/pure");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const preview = (path: string, text: string) => {
    client.setQueryData(["project-file-preview", "example", { link: path }, 0], {
      kind: "text",
      text,
    });
    return (
      <QueryClientProvider client={client}>
        <ProjectFileView key={path} sessionId="example" path={path} link={path} visible />
      </QueryClientProvider>
    );
  };
  try {
    const ui = render(preview("other/README.md", "# Heading\n\n" + "abc ".repeat(17000)));
    await waitFor(() =>
      expect(ui.container.querySelector(".hljs-section")?.textContent).toContain("Heading"),
    );
    ui.rerender(preview("other/file.unknownext", "<example>"));
    await act(async () => vi.dynamicImportSettled());
    expect(ui.container.textContent).toBe("<example>");
    expect(ui.container.querySelector("example")).toBeNull();
  } finally {
    try {
      await act(async () => {
        cleanup();
        client.clear();
        await new Promise<void>((resolve) => setImmediate(resolve));
      });
      await window.happyDOM.close();
    } finally {
      vi.unstubAllGlobals();
    }
  }
});
