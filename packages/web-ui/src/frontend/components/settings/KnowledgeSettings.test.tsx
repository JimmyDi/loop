import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { expect, test, vi } from "vitest";

import type { ModelStatus } from "../../../shared/knowledge";
import { i18n } from "../../i18n/setup";
import { KnowledgeSettings } from "./KnowledgeSettings";

test("checks status without downloading, tracks each model and supports repair and local model removal", async () => {
  const window = new Window({ url: "http://localhost/" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  const { render, fireEvent, cleanup, act } = await import("@testing-library/react/pure");
  const language = i18n.language;
  const client = new QueryClient();
  const status: ModelStatus = {
    phase: "idle",
    installed: false,
    components: [
      { role: "embedding", name: "Encoder", bytes: 1000000, received: 0, active: false },
      { role: "reranking", name: "Ranker", bytes: 2000000, received: 0, active: false },
    ],
  };
  const progress = { current: "weights", received: 1500000, total: 3000000 };
  const downloading: ModelStatus = {
    ...status,
    phase: "installing",
    progress,
    components: [
      { ...status.components[0]!, received: 1000000 },
      { ...status.components[1]!, received: 500000, active: true },
    ],
  };
  const actions: string[] = [];
  const ocrActions: string[] = [];
  let response: ModelStatus = status;
  let offline = true;
  let deletion: Promise<Response> | undefined;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/knowledge/models?group=ocr")
      return Response.json({
        ...status,
        components: [
          { role: "detection", name: "Detector", bytes: 4819576, received: 0, active: false },
          { role: "recognition", name: "Reader", bytes: 16631306, received: 0, active: false },
        ],
      });
    if (init.body) {
      expect(url).toBe("/api/knowledge");
      const { action, group } = JSON.parse(String(init.body));
      if (group === "ocr") {
        ocrActions.push(action);
        return Response.json({
          ...status,
          installed: action !== "uninstallModels",
          components: [],
        });
      }
      actions.push(action);
      if (action === "uninstallModels" && deletion) return deletion;
    } else {
      expect(url).toBe("/api/knowledge/models");
      if (offline) return new Response(null, { status: 503 });
    }
    return Response.json(response);
  });
  try {
    await i18n.changeLanguage("en");
    const ui = render(
      <QueryClientProvider client={client}>
        <KnowledgeSettings />
      </QueryClientProvider>,
    );
    const click = async (name: string, next: ModelStatus) => {
      const button = await ui.findByRole("button", { name });
      response = next;
      fireEvent.click(button);
    };
    expect((await ui.findByRole("alert")).textContent).toContain("Could not load");
    offline = false;
    await click("Reload status", status);
    await ui.findByText("Embedding");
    expect(ui.getByText("Reranking")).toBeTruthy();
    expect(ui.queryByText("Encoder")).toBeNull();
    expect(ui.queryByText("Ranker")).toBeNull();
    const encoder = ui.getByRole("button", { name: "Embedding model details" });
    const ranker = ui.getByRole("button", { name: "Reranking model details" });
    expect(ui.getByText("1 MB").parentElement?.contains(encoder)).toBe(true);
    expect(ui.getByText("2 MB").parentElement?.contains(ranker)).toBe(true);
    fireEvent.click(encoder);
    expect(ui.getByRole("tooltip").textContent).toBe("Encoder");
    fireEvent.click(ranker);
    expect(ui.getByRole("tooltip").textContent).toBe("Ranker");
    fireEvent.click(ranker);
    expect(ui.queryByRole("tooltip")).toBeNull();
    expect(ui.getByRole("status").textContent).toBe(
      "Loop tests both models automatically after installation.",
    );
    expect(actions).toEqual([]);
    const steps = [...ui.container.querySelectorAll(".voice-setup-step")];
    expect(steps.map((step) => step.querySelector("h4")?.textContent)).toEqual([
      "Search models",
      "OCR (optional)",
      "Verify models",
    ]);
    expect(
      steps.map((step) => step.querySelector(".voice-setup-step-number")?.textContent),
    ).toEqual(["Step 1", "Step 2", "Step 3"]);
    expect(steps[1]?.querySelector(".voice-setup-step-detail p")).toBeNull();
    expect(ui.getByRole("button", { name: "OCR · Download and install" })).toBeTruthy();
    const download = ui.getByRole("button", { name: "Download and install" });
    const remove = { name: "Delete local models" };
    expect(ui.queryByRole("button", remove)).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "OCR · Download and install" }));
    fireEvent.click(await ui.findByRole("button", { name: "OCR · Delete local models" }));
    await ui.findByRole("button", { name: "OCR · Download and install" });
    expect(ocrActions).toEqual(["installModels", "uninstallModels"]);
    expect(download.textContent).toBe("");
    expect(download.title).toBe("Download and install");
    expect(download.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    await click("Download and install", downloading);
    expect((await ui.findByRole("button", { name: "Pause" })).title).toBe("Pause");
    expect(ui.queryByRole("button", remove)).toBeNull();
    expect(
      ui.getByRole("button", { name: "OCR · Download and install" }).hasAttribute("disabled"),
    ).toBe(true);
    const heading = ui.getByText("Search models").parentElement!;
    expect(heading.querySelector('[role="status"], [role="alert"]')).toBeNull();
    expect(ui.queryByText("2 MB / 3 MB")).toBeNull();
    const ring = await ui.findByRole("progressbar", { name: "Reranking" });
    expect(ring.getAttribute("aria-valuenow")).toBe("25");
    expect(ui.getByRole("img", { name: "Embedding · Completed" }).getAttribute("data-state")).toBe(
      "completed",
    );
    await click("Pause", { ...downloading, phase: "paused" });
    await ui.findByRole("button", { name: "Resume download" });
    expect(heading.querySelector('[role="status"], [role="alert"]')).toBeNull();
    expect(ui.queryByText(/Download paused/)).toBeNull();
    await click("Resume download", { ...status, phase: "error", error: "assets_unavailable" });
    const unavailable = await ui.findByRole("alert");
    expect(unavailable.textContent).toContain("unavailable");
    expect(heading.lastElementChild).toBe(unavailable);
    expect(
      unavailable.previousElementSibling?.contains(ui.getByRole("button", { name: "Retry setup" })),
    ).toBe(true);
    expect(unavailable.firstElementChild?.matches('svg[aria-hidden="true"]')).toBe(true);
    for (const [error, message] of [
      ["download_timeout", "timed out"],
      ["invalid_manifest", "failed verification"],
      ["invalid_resource", "failed verification"],
    ] as const) {
      response = { ...status, phase: "error", error };
      await act(async () => {
        await client.invalidateQueries();
      });
      await ui.findByText(new RegExp(message));
    }
    const verifying = {
      ...downloading,
      progress: { current: "verify", received: progress.total, total: progress.total },
      components: status.components.map((item) => ({ ...item, received: item.bytes })),
    };
    await click("Retry setup", verifying);
    await ui.findByText("Checking both models…");
    expect(ui.queryByRole("button", remove)).toBeNull();
    expect(ui.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(ui.queryByText(/Both models are ready/)).toBeNull();
    response = { ...verifying, phase: "error", error: "install_failed" };
    await act(async () => {
      await client.invalidateQueries();
    });
    expect((await ui.findByRole("alert")).textContent).toContain("verification failed");
    expect(ui.queryByText(/Both models are ready/)).toBeNull();
    await click("Retry setup", { ...status, installed: true });
    await ui.findByText(/Both models are ready/);
    await click("Repair installation", { ...status, phase: "error", error: "disk_space" });
    expect((await ui.findByRole("alert")).textContent).toContain("disk space");
    const ready = { ...status, installed: true };
    await click("Retry setup", ready);
    const trash = await ui.findByRole("button", remove);
    expect(trash.title).toBe(remove.name);
    expect(trash.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    const pending = Promise.withResolvers<Response>();
    deletion = pending.promise;
    await click(remove.name, ready);
    await vi.waitFor(() => expect(trash.hasAttribute("disabled")).toBe(true));
    expect(ui.getByRole("button", { name: "Repair installation" }).hasAttribute("disabled")).toBe(
      true,
    );
    pending.resolve(new Response(null, { status: 500 }));
    expect((await ui.findByRole("alert")).textContent).toContain("Could not delete");
    deletion = undefined;
    client.setQueryData(["task-sources", "task"], []);
    await click(remove.name, status);
    await ui.findByRole("button", { name: "Download and install" });
    expect(ui.queryByRole("button", remove)).toBeNull();
    expect(ui.queryByRole("button", { name: "Repair installation" })).toBeNull();
    expect(ui.queryByText(/Both models are ready/)).toBeNull();
    expect(ui.queryByRole("alert")).toBeNull();
    expect(client.getQueryState(["task-sources", "task"])?.isInvalidated).toBe(true);
    expect(actions).toEqual([
      "installModels",
      "pauseModels",
      "installModels",
      "installModels",
      "installModels",
      "installModels",
      "installModels",
      "uninstallModels",
      "uninstallModels",
    ]);
  } finally {
    cleanup();
    client.clear();
    await i18n.changeLanguage(language);
    vi.unstubAllGlobals();
    await window.happyDOM.close();
  }
});
