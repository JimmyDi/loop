import { Worker } from "node:worker_threads";
import type { DiskSample } from "./details";
import type { PersistenceReply, PersistenceRequest, Restored } from "./persistence";

const entry = import.meta.url.endsWith(".ts")
  ? new URL("./diagnostics-worker.ts", import.meta.url)
  : new URL("./diagnostics-worker.js", import.meta.url);

// DiagnosticStore serializes calls. Keep the process alive only while a request is outstanding.
export class PersistenceClient {
  private worker?: Worker;
  disk?: DiskSample;
  private nextSample = 0;
  needsSample() {
    if (Date.now() < this.nextSample) return false;
    this.nextSample = Date.now() + 5000;
    return true;
  }
  constructor(private readonly root: string) {}

  private open() {
    const worker = new Worker(entry, {
      workerData: { root: this.root },
      execArgv: [],
      name: "loop-diagnostics",
    });
    worker.on("error", () => {
      if (this.worker === worker) this.worker = undefined;
    });
    worker.once("exit", () => {
      if (this.worker === worker) this.worker = undefined;
    });
    this.worker = worker;
    return worker;
  }

  request(command: PersistenceRequest) {
    return new Promise<Restored | undefined>((resolve, reject) => {
      const worker = this.worker ?? this.open();
      const cleanup = () => {
        worker.off("message", reply);
        worker.off("exit", fail);
        worker.off("error", fail);
        worker.unref();
      };
      const fail = () => {
        cleanup();
        reject(new Error("diagnostics_storage_failed"));
      };
      const reply = (message: PersistenceReply) => {
        if (!message.ok) return fail();
        cleanup();
        if (message.disk) {
          this.disk = message.disk;
          this.nextSample = Date.now() + 5000;
        }
        resolve(message.restored);
      };
      worker.once("message", reply);
      worker.once("exit", fail);
      worker.once("error", fail);
      worker.ref();
      try {
        worker.postMessage(command);
      } catch {
        fail();
      }
    });
  }

  async close() {
    const worker = this.worker;
    this.worker = undefined;
    await worker?.terminate();
  }
}
