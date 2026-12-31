import {
  appendFileSync,
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { lifetime } from "./record.ts";

export const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

const filename = /^\d{4}-\d{2}-\d{2}\.jsonl$/;
const noFollow = constants.O_NOFOLLOW ?? 0;
const readLines = (path: string, visit: (line: string) => void) => {
  const fd = openSync(path, constants.O_RDONLY | noFollow);
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    const decoder = new TextDecoder();
    let partial = "";
    for (;;) {
      const count = readSync(fd, buffer);
      if (!count) break;
      const lines = decoder.decode(buffer.subarray(0, count), { stream: true }).split("\n");
      lines[0] = partial + lines[0];
      partial = lines.pop()!;
      for (const line of lines) if (line) visit(line);
    }
    partial += decoder.decode();
    if (partial) visit(partial);
    return partial.length > 0;
  } finally {
    closeSync(fd);
  }
};

export class DailyFiles {
  private readonly directory: string;
  private checkpoints?: string;

  constructor(root: string) {
    this.directory = join(root, "diagnostics");
  }

  private days() {
    const stat = lstatSync(this.directory, { throwIfNoEntry: false });
    if (!stat) return [];
    if (!stat.isDirectory()) throw new Error("invalid_diagnostics_directory");
    const days: string[] = [];
    for (const entry of readdirSync(this.directory, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (filename.test(entry.name)) days.push(entry.name.slice(0, 10));
      else if (
        entry.name === "pending.json.tmp" ||
        (entry.name.endsWith(".tmp") && filename.test(entry.name.slice(0, -4)))
      ) {
        unlinkSync(join(this.directory, entry.name));
      }
    }
    return days.sort();
  }

  private path(day: string) {
    return join(this.directory, day + ".jsonl");
  }

  read(now: number, visit: (day: string, line: string) => void) {
    const oldest = dayOf(now - lifetime);
    const today = dayOf(now);
    let compact = false;
    for (const day of this.days()) {
      if (day > today) continue;
      if (day < oldest) {
        compact = true;
        continue;
      }
      if (readLines(this.path(day), (line) => visit(day, line))) compact = true;
    }
    return compact;
  }

  private prepare() {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    if (!lstatSync(this.directory).isDirectory()) throw new Error("invalid_diagnostics_directory");
  }

  private open(day: string) {
    this.prepare();
    return openSync(
      this.path(day),
      constants.O_APPEND | constants.O_WRONLY | constants.O_CREAT | noFollow,
      0o600,
    );
  }

  appendSync(day: string, text: string) {
    const fd = this.open(day);
    try {
      appendFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
  }

  // Replace each day atomically, oldest first so retired document links disappear before their successors.
  replace(days: Map<string, string>) {
    const existing = this.days();
    if (days.size) this.prepare();
    for (const day of [...new Set([...existing, ...days.keys()])].sort()) {
      const path = this.path(day);
      const body = days.get(day);
      if (!body) {
        unlinkSync(path);
        continue;
      }
      this.replaceFile(path, body);
    }
  }

  private replaceFile(path: string, body: string) {
    const temp = path + ".tmp";
    try {
      writeFileSync(temp, body, { flag: "wx", mode: 0o600 });
      renameSync(temp, path);
    } finally {
      if (lstatSync(temp, { throwIfNoEntry: false })?.isFile()) unlinkSync(temp);
    }
  }

  readCheckpoints() {
    const path = join(this.directory, "pending.json");
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) {
      this.checkpoints = "";
      return [];
    }
    if (!stat.isFile()) throw new Error("invalid_checkpoint_file");
    const fd = openSync(path, constants.O_RDONLY | noFollow);
    try {
      this.checkpoints = readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
    try {
      const data = JSON.parse(this.checkpoints);
      if (Array.isArray(data)) return data;
    } catch {
      // A damaged checkpoint must not hide previously saved failures.
    }
    this.checkpoints = "invalid";
    return [];
  }

  saveCheckpoints(text: string, force = false) {
    if (!force && this.checkpoints === text) return;
    const path = join(this.directory, "pending.json");
    if (text) {
      this.prepare();
      this.replaceFile(path, text);
    } else if (lstatSync(path, { throwIfNoEntry: false })?.isFile()) unlinkSync(path);
    this.checkpoints = text;
  }
}
