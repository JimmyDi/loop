import { expect, test } from "vitest";
import { contentFindings } from "./content.ts";
import { addedCategories, highRiskPath, publicCommitEmail } from "./rules.ts";

const png = (chunk: string): Buffer => {
  const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const emptyChunk = (name: string) => {
    const bytes = Buffer.alloc(12);
    bytes.write(name, 4);
    return bytes;
  };
  return Buffer.concat([header, emptyChunk(chunk), emptyChunk("IEND")]);
};

const webpWithXmp = (): Buffer => {
  const bytes = Buffer.alloc(20);
  bytes.write("RIFF");
  bytes.writeUInt32LE(12, 4);
  bytes.write("WEBPXMP ", 8);
  return bytes;
};

const jpegWithExif = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 3, 0, 0xff, 0xd9]);
const privateEmail = ["fixture", ["synthetic", "com"].join(".")].join("@");
const privatePath = ["", "Users", "synthetic-account", "project"].join("/");

test("blocks new personal text while allowing public placeholders and pre-existing matches", () => {
  const text = privateEmail + " " + privatePath;
  expect(addedCategories(text, "doc.md")).toEqual(["Local home path", "Email address"]);
  expect(addedCategories(text, "doc.md", text)).toEqual([]);
  expect(addedCategories("", "doc.md", text)).toEqual([]);
  expect(addedCategories(text + " " + privateEmail, "doc.md", text)).toEqual(["Email address"]);
  expect(
    addedCategories("fixture@example.com fixture@site.test /home/example/file", "doc.md"),
  ).toEqual([]);
  expect(addedCategories(privateEmail, "THIRD_PARTY_LICENSES.md")).toEqual([]);
  expect(addedCategories("uses: actions/checkout@v7.0.1", "check.yml")).toEqual([]);
  expect(publicCommitEmail("12345+example[bot]@users.noreply.github.com")).toBe(true);
  expect(publicCommitEmail("noreply@github.com")).toBe(true);
  expect(publicCommitEmail(privateEmail)).toBe(false);
});

test("blocks high-risk tracked paths but keeps the environment template available for content scanning", () => {
  expect(
    [".env.foo", "config/.loop/a", "nested/.DS_Store", "package.tgz", "db.sqlite3-wal"].every(
      highRiskPath,
    ),
  ).toBe(true);
  expect(highRiskPath("config/.env.example")).toBe(false);
  expect(contentFindings("config/.env.example", Buffer.from(privateEmail))).toEqual([
    "Email address",
  ]);
});

test("inspects metadata containers for new PNG, JPEG and WebP assets and flags malformed images", () => {
  expect(contentFindings("docs/assets/demo.png", png("IDAT"))).toEqual([]);
  expect(contentFindings("docs/assets/demo.png", png("iTXt"))).toEqual(["Image carries metadata"]);
  expect(contentFindings("docs/assets/demo.jpg", jpegWithExif)).toEqual(["Image carries metadata"]);
  expect(contentFindings("website/public/demo.webp", webpWithXmp())).toEqual([
    "Image carries metadata",
  ]);
  expect(contentFindings("website/public/demo.png", Buffer.alloc(0))).toEqual([
    "Unverifiable image",
  ]);
});
