export type RuntimeFile = { path: string; bytes: number; sha256: string };

const libraryPatterns = new Map([
  ["darwin", /^lib\/libonnxruntime(?:\.[0-9]+)*\.dylib$/],
  ["linux", /^lib\/libonnxruntime\.so(?:\.[0-9]+)*$/],
  ["win32", /^onnxruntime\.dll$/],
]);

export const runtimeFiles = <T extends RuntimeFile>(files: readonly T[], platform: string): T[] => {
  const library = libraryPatterns.get(platform.split("-")[0]!);
  if (!library || !files.some((file) => library.test(file.path))) return [];
  return files.filter(
    (file) =>
      library.test(file.path) || /^licenses\/onnxruntime(?:-[a-z-]+)?\.txt$/.test(file.path),
  );
};
