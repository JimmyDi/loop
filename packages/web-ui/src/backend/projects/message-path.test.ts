import { homedir } from "node:os";
import { resolve } from "node:path";
import { expect, test, vi } from "vitest";

import { openMessagePath, resolveMessagePath } from "./message-path";

const execute = vi.hoisted(() =>
  vi.fn((_command: string, _args: string[], callback: () => void) => callback()),
);
vi.mock("node:child_process", () => ({ execFile: execute }));

test("resolves home-relative links independently of the session directory", () => {
  const cwd = resolve(homedir(), "workspace");
  expect(resolveMessagePath(cwd, "~/report.docx")).toBe(resolve(homedir(), "report.docx"));
  expect(resolveMessagePath(cwd, "report.docx")).toBe(resolve(cwd, "report.docx"));
});

test("reveals the selected directory without launching a real file manager", async () => {
  const result = await openMessagePath({}, process.cwd(), "./");
  expect(await result.json()).toEqual({ kind: "directory" });
  const target = resolve(".");
  if (process.platform === "darwin")
    expect(execute.mock.calls[0]?.slice(0, 2)).toEqual(["open", ["-R", target]]);
  else if (process.platform === "win32")
    expect(execute.mock.calls[0]?.slice(0, 2)).toEqual(["explorer.exe", ["/select,", target]]);
  else expect(execute.mock.calls[0]?.[1]).toContain("org.freedesktop.FileManager1.ShowItems");
});
