import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { hasOnnxRuntime, installOnnxRuntime } from "./store";

const library =
  process.platform === "win32"
    ? "onnxruntime.dll"
    : process.platform === "darwin"
      ? "lib/libonnxruntime.dylib"
      : "lib/libonnxruntime.so.1";
const version = (text: string) => [
  {
    path: library,
    bytes: Buffer.byteLength(text),
    sha256: createHash("sha256").update(text).digest("hex"),
  },
];
const populate = (text: string) => async (target: string) => {
  const file = join(target, library);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
};
const signal = new AbortController().signal;
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "runtime-test-"));
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

test("two consumers install the same files once and keep independent loader paths", async () => {
  const load = vi.fn(populate("first"));
  const first = join(root, "first");
  const second = join(root, "second");
  const files = version("first");
  await Promise.all(
    [first, second].map((target) => installOnnxRuntime(root, files, target, signal, load)),
  );
  expect(load).toHaveBeenCalledTimes(1);
  const info = await stat(join(first, library));
  if (info.nlink > 1) expect((await stat(join(second, library))).ino).toBe(info.ino);
  await rm(first, { recursive: true });
  expect(await readFile(join(second, library), "utf8")).toBe("first");
  await installOnnxRuntime(root, version("other"), first, signal, populate("other"));
  expect(await readFile(join(first, library), "utf8")).toBe("other");
  expect(await hasOnnxRuntime(root, files, true)).toBe(true);
});

test("validates same-size legacy content before adoption and repairs corrupt cached bytes", async () => {
  const files = version("valid");
  const old = join(root, "legacy");
  await populate("wrong")(old);
  await expect(installOnnxRuntime(root, files, old, signal)).rejects.toThrow(
    "onnx_runtime_integrity_failed",
  );
  expect(await hasOnnxRuntime(root, files)).toBe(false);
  await populate("valid")(old);
  await installOnnxRuntime(root, files, old, signal);
  expect(await hasOnnxRuntime(root, files, true)).toBe(true);
  if ((await stat(join(old, library))).nlink > 1) {
    await populate("wrong")(old);
    expect(await hasOnnxRuntime(root, files, true)).toBe(false);
  }
  const next = join(root, "next");
  await installOnnxRuntime(root, files, next, signal, populate("valid"));
  expect(await readFile(join(next, library), "utf8")).toBe("valid");
});

test("interrupted staging and aborted lock waits do not publish partial files", async () => {
  const controller = new AbortController();
  const files = version("valid");
  const first = join(root, "first");
  const staged = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const work = installOnnxRuntime(root, files, first, controller.signal, async (dir) => {
    await populate("valid")(dir);
    staged.resolve();
    await resume.promise;
  });
  await staged.promise;
  const other = installOnnxRuntime(
    root,
    files,
    join(root, "second"),
    AbortSignal.timeout(25),
    populate("valid"),
  );
  await expect(other).rejects.toThrow();
  controller.abort();
  resume.resolve();
  await expect(work).rejects.toThrow();
  expect(await hasOnnxRuntime(root, files)).toBe(false);
  await installOnnxRuntime(root, files, first, signal, populate("valid"));
  expect(await hasOnnxRuntime(root, files, true)).toBe(true);
});

test("rejects unexpected paths and a redirected cache directory", async () => {
  const files = version("valid");
  const install = (path: string) =>
    installOnnxRuntime(
      root,
      [{ ...files[0]!, path }],
      join(root, "engine"),
      signal,
      populate("valid"),
    );
  await expect(install("../other")).rejects.toThrow("onnx_runtime_files_invalid");
  const sibling = join(root, "sibling");
  await mkdir(sibling);
  await symlink(sibling, join(root, "runtime"), "junction");
  await expect(install(library)).rejects.toThrow("onnx_runtime_path_invalid");
  await expect(stat(join(sibling, "onnxruntime"))).rejects.toMatchObject({ code: "ENOENT" });
});
