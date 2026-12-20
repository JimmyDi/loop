import { expect, test, vi } from "vitest";

import { fileAction } from "./file-actions";

const execute = vi.hoisted(() =>
  vi.fn((cmd: string, ...args: unknown[]) => {
    const done = args.at(-1) as (error: null, result: unknown) => void;
    done(null, {
      stdout: cmd.endsWith("osascript")
        ? JSON.stringify([{ path: "/Applications/Editor.app", name: "Editor", preferred: true }])
        : "",
    });
  }),
);
vi.mock("node:child_process", () => ({ execFile: execute }));

test("only supported documents can launch, and default opening uses a separate path argument", async () => {
  await expect(fileAction("/tmp/example.sh", { action: "open" })).rejects.toMatchObject({
    status: 400,
  });
  expect(execute).not.toHaveBeenCalled();
  const path = "/tmp/test file.docx";
  await fileAction(path, { action: "open" });
  expect(execute.mock.calls.at(-1)?.[1]).toContain(path);
  await fileAction(path, { action: "reveal" });
  expect(execute.mock.calls.length).toBeGreaterThan(1);
});

test.runIf(process.platform === "darwin")(
  "only registered app IDs are accepted and paths stay private",
  async () => {
    const path = "/tmp/result.docx";
    const choices = await (await fileAction(path, { action: "list" })).json();
    expect(choices.apps[0]).toEqual({ name: "Editor", preferred: true, id: expect.any(String) });
    await expect(
      fileAction(path, { action: "open", id: "/Applications/Other.app" }),
    ).rejects.toMatchObject({ status: 400 });
    await fileAction(path, { action: "open", id: choices.apps[0].id });
    expect(execute.mock.calls.at(-1)?.[1]).toEqual(["-a", "/Applications/Editor.app", path]);
  },
);
