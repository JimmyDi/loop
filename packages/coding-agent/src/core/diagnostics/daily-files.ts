import {
  appendFile,
  appendFileSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { lifetime } from "./record";

export const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

const filename = /^\d{4}-\d{2}-\d{2}\.jsonl$/;
const noFollow = constants.O_NOFOLLOW ?? 0;
// Normal files are compacted well before this limit. Bound startup reads even after corruption.
const maxBytes = 4 * 1024 * 1024;

const readTail = (path: string) => {
  const fd = openSync(path, constants.O_RDONLY | noFollow);
  try {
    const { size } = fstatSync(fd);
    const buffer = Buffer.alloc(Math.min(size, maxBytes));
    const offset = size - buffer.length;
    let used = 0;
    while (used < buffer.length) {
      const count = readSync(fd, buffer, used, buffer.length - used, offset + used);
      if (!count) break;
      used += count;
    }
    const text = buffer.toString("utf8", 0, used);
    return offset ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(fd);
  }
};

export class DailyFiles {
  private readonly directory: string;
  private checkpoints = "";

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

  read(visit: (day: string, line: string) => void) {
    const oldest = dayOf(Date.now() - lifetime);
    const today = dayOf(Date.now());
    let compact = false;
    for (const day of this.days()) {
      if (day > today) continue;
      if (day < oldest) {
        compact = true;
        continue;
      }
      const text = readTail(this.path(day));
      if (!text.endsWith("\n")) compact = true;
      for (const line of text.split("\n")) if (line) visit(day, line);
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

  append(day: string, text: string, done: (failed: boolean) => void) {
    // Open before yielding. Clear can unlink the file without a delayed append recreating it.
    const fd = this.open(day);
    try {
      appendFile(fd, text, (error) => {
        try {
          closeSync(fd);
        } catch {
          done(true);
          return;
        }
        done(Boolean(error));
      });
    } catch (error) {
      closeSync(fd);
      throw error;
    }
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
    if (!stat) return [];
    if (!stat.isFile()) throw new Error("invalid_checkpoint_file");
    this.checkpoints = readTail(path);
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
