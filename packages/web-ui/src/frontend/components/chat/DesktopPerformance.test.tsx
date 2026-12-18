// @vitest-environment jsdom
import { act, fireEvent, render, cleanup } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import "../../i18n/setup";
import { api } from "../../lib/api";
import { DesktopPerformance } from "./DesktopPerformance";
vi.mock("../../lib/api", () => ({ api: vi.fn() }));
test("takes one local animation sample and one status request only on demand", async () => {
  vi.useFakeTimers();
  try {
    vi.mocked(api).mockResolvedValue({
      lastAction: { name: "snapshot", durationMs: 37 },
      lastNavigationMs: 99,
    });
    const view = render(<DesktopPerformance sessionId="sample" />);
    expect(api).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(view.getByText("snapshot 37 ms")).toBeTruthy();
    expect(view.getByText(/99 ms/)).toBeTruthy();
    expect(view.getByText(/[0-9]+ FPS/)).toBeTruthy();
    expect(api).toHaveBeenCalledOnce();
    fireEvent.click(view.getByRole("button"));
    expect(view.queryByText(/FPS/)).toBeNull();
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});
