import { execFileSync } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { platform } from "../catalog";

// Collect license texts for the host target from the locked Cargo sources.
const output = process.argv[2];
if (!output) throw new Error("Specify output directory");
const native = import.meta.dirname;
const host = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(/^host: (\S+)/m)?.[1];
if (!host) throw new Error("Unknown Rust host");
const metadata: {
  packages: {
    name: string;
    version: string;
    manifest_path: string;
    license: string;
    source: string | null;
  }[];
} = JSON.parse(
  execFileSync(
    "cargo",
    ["metadata", "--locked", "--offline", "--format-version=1", "--filter-platform", host],
    { cwd: native, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
  ),
);
const sections = [await readFile(join(native, "../../../../../../LICENSE"), "utf8")];
for (const crate of metadata.packages) {
  if (!crate.source) continue;
  const dir = dirname(crate.manifest_path);
  const files = (await readdir(dir, { withFileTypes: true })).filter(
    (f) => f.isFile() && /^(license|copying|notice)/i.test(f.name),
  );
  if (!files.length) throw new Error("Missing license for " + crate.name);
  sections.push(crate.name + " " + crate.version + " · " + crate.license);
  for (const file of files) sections.push(await readFile(join(dir, file.name), "utf8"));
}
await writeFile(join(output, "licenses-" + platform + ".txt"), sections.join("\n\n"));
