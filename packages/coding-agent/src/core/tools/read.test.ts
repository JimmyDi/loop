import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { crc32, deflateRawSync } from "node:zlib";
import { expect, test } from "vitest";

import { PermissionPolicy } from "../permissions/policy";
import { createReadTool } from "./read";

test("read honors line ranges and truncates long output", async () => {
  const dir = await mkdtemp(join(tmpdir(), "loop-read-"));

  try {
    await writeFile(join(dir, "file.txt"), "one\ntwo\nthree");

    const tool = createReadTool(dir);

    expect(
      await tool.execute({ path: "file.txt", offset: 2, limit: 1 }, new AbortController().signal),
    ).toEqual([{ type: "text", text: "two" }]);
    await expect(
      tool.execute({ path: "file.txt", offset: 5 }, new AbortController().signal),
    ).rejects.toThrow("beyond");
    await writeFile(join(dir, "file.txt"), "line\n".repeat(3000));
    expect(
      JSON.stringify(await tool.execute({ path: "file.txt" }, new AbortController().signal)),
    ).toContain("truncated");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const zipFixture = (files: Record<string, Buffer>): Buffer => {
  const content: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, bytes] of Object.entries(files)) {
    const key = Buffer.from(name);
    const compressed = deflateRawSync(bytes);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(crc32(bytes), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(key.length, 26);
    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50);
    header.copy(index, 6, 4, 30);
    index.writeUInt32LE(offset, 42);
    content.push(header, key, compressed);
    directory.push(index, key);
    offset += header.length + key.length + compressed.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...content, central, end]);
};

test("read returns visual input for files and archive members and pages Word text and tables", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "loop-read-formats-"));
  const tool = createReadTool(cwd);
  const read = (path: string, args: Record<string, unknown> = {}) =>
    tool.execute({ path, ...args }, new AbortController().signal);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNM0AAAAASUVORK5CYII=",
    "base64",
  );
  const document =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Heading &amp; text</w:t></w:r></w:p>' +
    "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Left</w:t></w:r></w:p></w:tc>" +
    "<w:tc><w:p><w:r><w:t>Right</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>";
  try {
    await writeFile(join(cwd, "image.png"), png);
    await writeFile(join(cwd, "fake.png"), "not an image");
    await writeFile(
      join(cwd, "archive.zip"),
      zipFixture({
        "docs/readme.txt": Buffer.from("one\ntwo"),
        "image.png": png,
        "oversized.txt": Buffer.alloc(8 * 1024 * 1024 + 1),
      }),
    );
    await writeFile(
      join(cwd, "report.docx"),
      zipFixture({
        "word/document.xml": Buffer.from(document),
        "word/media/image.png": png,
      }),
    );
    const visual = [{ type: "image", mimeType: "image/png", data: png.toString("base64") }];
    await writeFile(join(cwd, "image.data"), png);
    await symlink(join(cwd, "image.data"), join(cwd, "alias.png"), "file");
    await expect(read("alias.png")).resolves.toEqual(visual);
    await expect(read("image.png")).resolves.toEqual(visual);
    await expect(read("fake.png")).rejects.toThrow("does not match");
    await expect(read("archive.zip", { limit: 1 })).resolves.toEqual([
      { type: "text", text: 'file\t7 bytes\t"docs/readme.txt"' },
    ]);
    await expect(read("archive.zip", { entry: "docs/readme.txt", offset: 2 })).resolves.toEqual([
      { type: "text", text: "two" },
    ]);
    await expect(read("archive.zip", { entry: "image.png" })).resolves.toEqual(visual);
    await expect(read("archive.zip", { entry: "oversized.txt" })).rejects.toThrow(
      "read size limit",
    );
    await expect(read("archive.zip", { entry: "missing.txt" })).rejects.toThrow("not found");
    await expect(read("report.docx", { limit: 2 })).resolves.toEqual([
      { type: "text", text: "# Heading & text\nLeft | Right" },
    ]);
    await expect(read("report.docx", { entry: "word/media/image.png" })).resolves.toEqual(visual);
    await expect(read("report.doc")).rejects.toThrow("convert it to .docx");
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
});

test.each(["read-only", "workspace-write"] as const)(
  "%s identifies a ZIP alias by its requested name",
  async (permissionPreset) => {
    const cwd = await mkdtemp(join(tmpdir(), "loop-read-alias-"));
    try {
      const target = join(cwd, "archive.data");
      await writeFile(target, zipFixture({ "note.txt": Buffer.from("sample") }));
      await symlink(target, join(cwd, "alias.zip"), "file");
      const tool = createReadTool(cwd, new PermissionPolicy(cwd, { permissionPreset }));
      const signal = new AbortController().signal;
      await expect(tool.execute({ path: "alias.zip", entry: "note.txt" }, signal)).resolves.toEqual(
        [{ type: "text", text: "sample" }],
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  },
);
