import { mkdtemp, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { expect, test, vi } from "vitest";
import { KnowledgeLibrary } from "./library";
import { knowledgeTools } from "./tools";
import { KnowledgeManager } from "./manager";

vi.mock("../model-runtime", () => ({
  knowledgeModel: () => ({
    id: "fixture",
    embed: async (texts: string[]) => texts.map(() => new Float32Array([1])),
    query: async () => new Float32Array([1]),
    rank: async (_query: string, texts: string[]) => texts.map(() => 1),
  }),
}));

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

const pdf = (text: string, withOutline = false, extra = "") => {
  const stream = "BT /F1 12 Tf 50 700 Td (" + text + ") Tj ET" + extra;
  const objects = [
    withOutline
      ? "<< /Type /Catalog /Pages 2 0 R /Outlines 6 0 R >>"
      : "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
  ];
  if (withOutline)
    objects.push(
      "<< /Type /Outlines /First 7 0 R /Last 7 0 R /Count 2 >>",
      "<< /Title (Guide) /Parent 6 0 R /Dest [3 0 R /Fit] /First 8 0 R /Last 8 0 R /Count 1 >>",
      "<< /Title (Example) /Parent 7 0 R /Dest [3 0 R /Fit] >>",
    );
  const size = objects.length + 1;
  let data = "%PDF-1.4\n";
  let table = "xref\n0 " + size + "\n0000000000 65535 f \n";
  objects.forEach((obj, i) => {
    table += String(data.length).padStart(10, "0") + " 00000 n \n";
    data += i + 1 + " 0 obj\n" + obj + "\nendobj\n";
  });
  return Buffer.from(
    data +
      table +
      "trailer\n<< /Size " +
      size +
      " /Root 1 0 R >>\nstartxref\n" +
      data.length +
      "\n%%EOF",
  );
};

async function* chunks(bytes: Buffer) {
  yield bytes.subarray(0, 1);
  yield bytes.subarray(1);
}
const signal = new AbortController().signal;

test.each([
  ["guide.PDF", pdf("Example"), "Page 1\nExample"],
  [
    "sheet.xlsx",
    zipFixture({
      "xl/workbook.xml": Buffer.from(
        '<workbook xmlns:r="urn:rel"><sheets><sheet name="库存" r:id="sheet"/></sheets></workbook>',
      ),
      "xl/_rels/workbook.xml.rels": Buffer.from(
        '<Relationships><Relationship Id="sheet" Target="/xl/worksheets/sheet3.xml"/><Relationship Id="str" Type="rel/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
      ),
      "xl/sharedStrings.xml": Buffer.from("<sst><si><r><t>名</t></r><r><t>称</t></r></si></sst>"),
      "xl/worksheets/sheet3.xml": Buffer.from(
        '<worksheet><row><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Example</t></is></c><c r="D1"><f>1+2</f><v>3</v></c></row></worksheet>',
      ),
    }),
    "Sheet: 库存\nA1: 名称\nC1: Example\nD1: 3",
  ],
  [
    "slides.pptx",
    zipFixture({
      "ppt/presentation.xml": Buffer.from(
        '<presentation xmlns:r="urn:rel"><sldId id="257" r:id="b"/><sldId id="256" r:id="a"/></presentation>',
      ),
      "ppt/_rels/presentation.xml.rels": Buffer.from(
        '<Relationships><Relationship Id="a" Target="slides/slide1.xml"/><Relationship Id="b" Target="slides/slide2.xml"/></Relationships>',
      ),
      "ppt/slides/slide1.xml": Buffer.from("<p><t>结尾</t></p>"),
      "ppt/slides/slide2.xml": Buffer.from("<p><t>Ex</t><t>ample</t></p>"),
    }),
    "Slide 1\nExample\nSlide 2\n结尾",
  ],
  ["notes.txt", Buffer.from("记录 Example"), "记录 Example"],
] as const)("imports, indexes and reads %s through a task", async (name, bytes, text) => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const store = new KnowledgeLibrary(dir);
    const id = await store.importFile(name, chunks(bytes), signal);
    expect(store.open(id)).toEqual({ name, text });
    await store.addSources("task", [id]);
    const manager = new KnowledgeManager("task", dir);
    const outline = manager.outline(id);
    if (name === "sheet.xlsx")
      expect(outline.entries[0]).toMatchObject({ title: "库存", line: 1, last: 4 });
    if (name === "slides.pptx") {
      expect(outline.entries.map((e) => e.title)).toEqual(["Example", "结尾"]);
      expect(manager.readRange({ documentId: id, startPage: 2 })).toMatchObject({
        line: 3,
        last: 4,
        body: "Slide 2\n结尾",
      });
    }
    if (name === "guide.PDF") expect(outline).toMatchObject({ kind: "page", pages: 1 });
    const [hit] = await manager.search("Example");
    expect(manager.read(hit!.id)).toMatchObject({
      body: text,
      documentId: id,
      line: 1,
      last: text.split("\n").length,
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("failed, cancelled and oversized imports never leave a partial document", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const store = new KnowledgeLibrary(dir);
    expect(KnowledgeLibrary.limits.uploadBytes).toBe(1024 ** 3);
    await expect(store.importFile("empty.pdf", chunks(pdf("")), signal)).rejects.toThrow(
      "knowledge_no_text",
    );
    await expect(
      store.importFile("bad.xlsx", chunks(Buffer.from("bad")), signal),
    ).rejects.toThrow();
    await expect(
      store.importFile(
        "large.txt",
        chunks(Buffer.alloc(KnowledgeLibrary.limits.documentBytes + 1)),
        signal,
      ),
    ).rejects.toThrow("knowledge_text_too_large");
    const controller = new AbortController();
    async function* cancelled() {
      yield Buffer.from("partial");
      controller.abort();
    }
    await expect(store.importFile("stop.pptx", cancelled(), controller.signal)).rejects.toThrow();
    expect(store.list()).toEqual([]);
    expect(
      (await readdir(join(dir, "knowledge"))).filter((name) => name.startsWith("import-")),
    ).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("native PDF bookmark levels and page targets survive renaming and reopening", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const library = new KnowledgeLibrary(dir);
    const id = await library.importFile("guide.pdf", chunks(pdf("Example", true)), signal);
    await library.addSources("task", [id]);
    library.rename(id, "Reference");
    const manager = new KnowledgeManager("task", dir);
    expect(knowledgeTools(manager).map((tool) => tool.name)).toEqual([
      "knowledge_list",
      "knowledge_outline",
      "knowledge_search",
      "knowledge_read",
    ]);
    expect(await manager.search("Example")).toMatchObject([{ documentId: id, page: 1 }]);
    const { image } = await manager.readPage(id, 1);
    expect(image).toMatchObject({
      type: "image",
      mimeType: "image/jpeg",
      data: expect.stringMatching(/^\/9j/),
    });
    await expect(manager.readPage(id, 2)).rejects.toThrow("Invalid PDF page");
    await expect(manager.readPage(id, 1, AbortSignal.abort())).rejects.toThrow();
    await expect(new KnowledgeManager("other", dir).readPage(id, 1)).rejects.toThrow("unavailable");
    expect(manager.outline(id)).toMatchObject({
      kind: "bookmark",
      pages: 1,
      entries: [
        { title: "Guide", level: 1, page: 1, line: 1 },
        { title: "Example", level: 2, page: 1, line: 1 },
      ],
    });
    expect(manager.readRange({ documentId: id, startPage: 1 }).body).toBe("Page 1\nExample");
    const pending = manager.readPage(id, 1);
    library.removeSources("task");
    await expect(pending).rejects.toThrow("unavailable");
    library.remove([id]);
    expect(await readdir(join(dir, "knowledge", "documents"))).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("native text follows column geometry even when the stream alternates columns", async () => {
  const dir = await mkdtemp(join(import.meta.dirname, ".library-"));
  try {
    const library = new KnowledgeLibrary(dir);
    const extra =
      " BT /F1 12 Tf 350 700 Td (Right) Tj ET BT /F1 12 Tf 50 685 Td (Continuation) Tj ET BT /F1 12 Tf 350 685 Td (End) Tj ET";
    const id = await library.importFile("report.pdf", chunks(pdf("Left", false, extra)), signal);
    expect(library.open(id)?.text.split(String.fromCharCode(10))).toEqual([
      "Page 1",
      "Left",
      "Continuation",
      "Right",
      "End",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
