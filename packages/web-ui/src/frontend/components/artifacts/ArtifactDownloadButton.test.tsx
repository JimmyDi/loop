// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from "@testing-library/react/pure";
import { expect, test, vi } from "vitest";

import "../../i18n/setup";
import { ArtifactDownloadButton } from "./ArtifactDownloadButton";
import { artifactDownloadEvent } from "../../lib/desktop-artifact-download";

test("shows a check mark and blocks another activation for three seconds", () => {
  vi.useFakeTimers();
  const files = [{ sessionId: "chat", artifactId: "file", name: "notes.txt" }];
  const activations: boolean[] = [];
  try {
    const ui = render(
      <div
        onClick={(event) => {
          activations.push(!event.defaultPrevented);
          event.preventDefault();
        }}
      >
        <ArtifactDownloadButton files={files} disabled={false} />
      </div>,
    );
    const download = ui.getByRole("link", { name: "Download" });
    const notice = ui.getByRole("status");
    const originalPath = download.querySelector("path")?.getAttribute("d");
    expect(notice.textContent).toBe("");
    fireEvent.click(download);
    expect(notice.textContent).toBe("Download requested");
    expect(download.getAttribute("aria-disabled")).toBe("true");
    expect(download.querySelector("path")?.getAttribute("d")).not.toBe(originalPath);
    act(() => vi.advanceTimersByTime(2999));
    fireEvent.click(download);
    expect(notice.textContent).toBe("Download requested");
    act(() => vi.advanceTimersByTime(1));
    expect(notice.textContent).toBe("");
    expect(download.hasAttribute("aria-disabled")).toBe(false);
    expect(download.querySelector("path")?.getAttribute("d")).toBe(originalPath);
    fireEvent.click(download);
    expect(activations).toEqual([true, false, true]);
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});

test("waits for the matching native download and opens Downloads on request", async () => {
  vi.useFakeTimers();
  const invoke = vi.fn().mockResolvedValue(undefined);
  Object.assign(window, {
    __LOOP_ARTIFACT_DOWNLOAD_STATUS__: true,
    __TAURI_INTERNALS__: { invoke },
  });
  const files = [{ sessionId: "chat", artifactId: "file", name: "notes.txt" }];
  try {
    const ui = render(
      <div onClick={(event) => event.preventDefault()}>
        <ArtifactDownloadButton files={files} disabled={false} />
      </div>,
    );
    const link = ui.getByRole("link", { name: "Download" });
    const url = new URL(link.getAttribute("href")!, "http://localhost");
    const id = url.searchParams.get("downloadRequest");
    expect(id).toBeTruthy();
    const notify = (status: string, request = id) =>
      act(() =>
        window.dispatchEvent(
          new CustomEvent(artifactDownloadEvent, { detail: { id: request, status } }),
        ),
      );

    fireEvent.click(link);
    expect(link.getAttribute("aria-disabled")).toBe("true");
    notify("complete", "other-request");
    notify("started");
    expect(ui.queryByText("Download complete")).toBeNull();
    act(() => vi.advanceTimersByTime(3000));
    expect(link.hasAttribute("aria-disabled")).toBe(false);
    expect(link.getAttribute("href")).not.toBe(url.pathname + url.search);
    fireEvent.click(link);
    notify("complete");
    expect(link.getAttribute("aria-disabled")).toBe("true");
    expect(ui.getByText("Download complete")).toBeTruthy();
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Open Downloads folder" }));
    });
    expect(ui.queryByText("Download complete")).toBeNull();
    expect(invoke).toHaveBeenCalledExactlyOnceWith("open_artifact_downloads");
  } finally {
    cleanup();
    vi.useRealTimers();
    Reflect.deleteProperty(window, "__LOOP_ARTIFACT_DOWNLOAD_STATUS__");
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  }
});
