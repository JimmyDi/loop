import { randomUUID } from "node:crypto";
import { causes } from "./causes";
import { stages, fileType, modelState } from "../knowledge/diagnostics";
import { type Attempt, initialFields } from "./attempt";
import {
  type Stage,
  type Transfer,
  voiceStages,
  type DiagnosticRecord,
  lifetime,
  environment,
  project,
  uuid,
} from "./record";

export class DiagnosticTrace {
  readonly #row: DiagnosticRecord;
  private since = Date.now();
  constructor(
    input: Attempt,
    private readonly write: (record: DiagnosticRecord) => void,
    private readonly valid: () => boolean,
    private readonly link: (document: string, row: DiagnosticRecord, generation?: string) => void,
  ) {
    const created =
      typeof input.created === "number" &&
      Number.isSafeInteger(input.created) &&
      input.created <= this.since &&
      input.created > this.since - lifetime
        ? input.created
        : this.since;
    const fields = initialFields(input);
    this.#row = project({
      traceId: uuid(input.traceId) ? input.traceId : randomUUID(),
      created,
      updated: this.since,
      environment: environment(),
      ...fields,
    });
    this.enter(fields.stage);
  }
  #generation?: string;
  get generation() {
    return this.#generation;
  }
  associate(document: string, generation?: string) {
    const row = this.summary();
    if (row && uuid(document) && (generation === undefined || uuid(generation))) {
      this.#generation = generation;
      this.link(document, row, generation);
    }
  }
  summary() {
    if (this.valid() && this.#row.created > Date.now() - lifetime) return project(this.#row);
  }
  private save() {
    try {
      const row = this.summary();
      if (row) this.write(row);
    } catch {
      /* Diagnostics are best effort. */
    }
  }
  private tick() {
    const r = this.#row;
    const now = Math.max(this.since, Date.now());
    const step = r.stages[r.stage];
    if (step.status === "running") {
      step.elapsedMs += now - this.since;
      step.status = "success";
    }
    r.updated = this.since = now;
    r.elapsedMs = now - r.created;
    return step;
  }
  enter(stage: Stage, persist = true) {
    const r = this.#row;
    if (r.result !== "running" || !Object.hasOwn(r.stages, stage)) return;
    this.tick();
    r.stage = stage;
    const step = r.stages[stage];
    step.started ??= this.since;
    step.status = "running";
    if (persist) this.save();
  }
  modelReady(ready: boolean) {
    this.#row.models = modelState(ready);
  }
  page(page?: number) {
    this.#row.page = page;
  }
  transfer(transfer: Transfer, persist = false) {
    this.#row.transfer = { ...transfer };
    if (persist) this.save();
  }
  rollback() {
    const r = this.#row;
    if (r.result === "running") this.tick().status = "skipped";
    r.result = "cancelled";
    r.code = "rolled_back";
    this.save();
  }
  pdf(pages: number, encrypted?: boolean, version?: string) {
    this.#row.parserVersion = version;
    this.#row.encrypted = encrypted;
    this.#row.pages = pages;
  }
  fileType(name: string) {
    this.#row.type = fileType(name);
  }
  size(bytes: number) {
    this.#row.bytes = bytes;
  }
  skip(stage: Stage) {
    const step = this.#row.stages[stage];
    if (step?.status === "not_started") step.status = "skipped";
  }
  fail(error: unknown) {
    const r = this.#row;
    if (r.result !== "running") return;
    this.tick().status = "failed";
    r.result = "failed";
    r.causes = causes(error);
    if (r.causes.includes("AbortError")) r.result = "cancelled";
    r.code = r.causes[0] ?? r.stage + "_failed";
    if (r.causes.includes("PasswordException")) r.encrypted = true;
    this.save();
  }
  finish() {
    const r = this.#row;
    if (r.result !== "running") return;
    this.tick();
    r.result = "success";
    for (const stage of r.module === "voice" ? voiceStages : stages) this.skip(stage);
    this.save();
  }
}
