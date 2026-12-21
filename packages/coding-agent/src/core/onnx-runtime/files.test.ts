import { expect, test } from "vitest";

import { runtimeFiles } from "./files";

test.each([
  ["darwin-arm64", "lib/libonnxruntime.dylib"],
  ["darwin-x64", "lib/libonnxruntime.1.28.2.dylib"],
  ["linux-arm64", "lib/libonnxruntime.so.1.28.2"],
  ["linux-x64", "lib/libonnxruntime.so"],
  ["win32-x64", "onnxruntime.dll"],
])("selects only the %s runtime and its own notices", (platform, library) => {
  const files = [
    library,
    "licenses/onnxruntime.txt",
    "licenses/onnxruntime-linked-dependencies.txt",
    "licenses/sherpa-onnx.txt",
    "loop-voice",
    "lib/libsherpa-onnx-c-api.so",
    "lib/../onnxruntime.dll",
  ].map((path) => ({ path, bytes: 1, sha256: "a".repeat(64) }));
  expect(runtimeFiles(files, platform)).toEqual(files.slice(0, 3));
  expect(runtimeFiles(files.slice(1), platform)).toEqual([]);
});
