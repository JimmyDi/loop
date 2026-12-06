import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import type { DesktopDownloads } from "../desktop-download";
import { desktopReleases } from "../desktop-releases-url";
import { DesktopDownload } from "./DesktopDownload";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("shows platform requirements and restores focus on Escape", () => {
  render(<DesktopDownload />);
  const trigger = screen.getByRole("button", { name: "下载 macOS" });
  fireEvent.click(trigger);
  expect(
    within(screen.getByRole("group", { name: "macOS (Intel)" })).getByText(/macOS 14/),
  ).toBeTruthy();
  expect(
    within(screen.getByRole("group", { name: "Windows (64-bit)" })).getByText(
      "支持 Windows 10 / 11 · Intel / AMD x64",
    ),
  ).toBeTruthy();
  const source = screen.getByRole("link", { name: "GitHub 发行版 · macOS (Intel)" });
  source.focus();
  fireEvent.keyDown(source, { key: "Escape" });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});

test("renders independent direct links and falls back to the provider releases page", () => {
  const github =
    desktopReleases.github + "/download/desktop-v0.11.0/darwin-x86_64-Loop_0.11.0_x64.dmg";
  const gitee =
    desktopReleases.gitee + "/download/desktop-v0.11.0/darwin-x86_64-Loop_0.11.0_x64.dmg";
  const downloads: DesktopDownloads = {
    version: "0.11.0",
    github: { "darwin-x86_64": { url: github, version: "0.11.0" } },
    gitee: {
      "darwin-x86_64": { url: gitee, version: "0.11.0" },
      "darwin-aarch64": { url: gitee, version: "0.10.0" },
    },
  };
  vi.stubGlobal("__DESKTOP_DOWNLOADS__", downloads);
  const fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
  render(<DesktopDownload />);
  fireEvent.click(screen.getByRole("button", { name: "下载 macOS" }));
  expect(screen.getAllByText("v0.11.0")).toHaveLength(1);
  expect(screen.getByText("v0.11.0").parentElement?.firstElementChild?.textContent).toBe("v0.11.0");
  const intel = within(screen.getByRole("group", { name: "macOS (Intel)" }));
  const giteeLink = intel.getByRole("link", { name: /^Gitee 0.11.0/ });
  const githubLink = intel.getByRole("link", { name: /^GitHub 0.11.0/ });
  expect(giteeLink.getAttribute("href")).toBe(gitee);
  expect(githubLink.getAttribute("href")).toBe(github);
  expect(giteeLink.textContent).toBe("Gitee");
  expect(githubLink.textContent).toBe("GitHub");
  expect(
    screen.getByRole("link", { name: "Gitee 发行版 · macOS (Apple silicon)" }).getAttribute("href"),
  ).toBe(desktopReleases.gitee);
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("puts Windows first on Windows", () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Windows NT 10.0; Win64; x64");
  render(<DesktopDownload />);
  fireEvent.click(screen.getByRole("button", { name: "下载 Windows" }));
  expect(within(screen.getAllByRole("group")[0]).getByText("Windows (64-bit)")).toBeTruthy();
});
