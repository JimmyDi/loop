# Local diagnostics

The local Web service owns one diagnostic store per Loop data directory. Knowledge uploads, explicit index retries and local voice installations can report failures without sending data to a remote service. Remote clients cannot query or clear this history.

## SDK lifecycle

Import `DiagnosticStore` from `@loop-harness/loop` and pass an isolated data directory to the constructor. Without a directory, summaries and associations stay in memory. Call `store.maintain()` once before accepting imports. It replays saved terminal results before marking unfinished records interrupted at their last checkpoint. If either database cannot be read at startup, recovery retries before the next attempt and during hourly cleanup. It preserves attempts started by the current owner and their document associations. If a write lock blocks an interruption update, the store retries that update. Hourly cleanup removes expired records. Call `store.close()` to attempt a final flush and stop timers. Use one lifecycle owner per directory.

Call `store.start({ type: "pdf", bytes: size })` before validation. Pass a fresh trace as the last argument to each [importFile, importWord or retryIndex](library.md) call. The store replaces a client trace ID that is still in use. Once the old record reaches 168 hours, a new attempt can reuse the ID even before the next cleanup. Call `trace.fail(error)` on outer validation or scheduling errors. The first terminal result wins for each import. An explicit batch rollback marks a removed document as cancelled with code `rolled_back`, even if indexing already finished. Invalid UTF-8 fails during parsing. Concurrent retries can share embedding work while each trace tracks the current stage and result separately.

## Finding an attempt

- `trace.summary()` returns a sanitized snapshot even when storage fails. A cleared or expired trace returns `undefined`.
- `store.list(traceId?)` returns unexpired reports, newest first. Times are Unix milliseconds. Stage durations accumulate across OCR pages and embedding batches. Unreached stages stay unstarted on failure and become skipped on success.
- `store.current(documentId)` returns the latest associated attempt independently of list pagination. The library registers the document and index generation when scheduling work. A newer tracked retry replaces the association immediately, including while running. Finishing an older attempt cannot replace it. Operations without a trace do not update this mapping.
- `store.current(documentId, { traceId })` checks that a known attempt is still current. A caller with the index generation can also supply `generation`. Every supplied field must match. A missing, mismatched or expired association returns `undefined`. Before a document exists, use the trace directly.

## Reading a report

Schema version 1 records the module, trace ID, runtime versions, elapsed time, stage timings, result and recognized cause codes. Unknown exceptions fall back to a stage code. An interrupted trace has result `failed` and code `interrupted`. A user abort has result `cancelled`.

For Knowledge, distinguish validation, upload, parsing, OCR, storage, chunking, embedding and index writes. PDFs can include parser version, encryption status, page count and the page active at failure. A successful upload can still have a later indexing failure. Retry the index for that document.

For Voice, pass the store in the optional `diagnostics` field of [installation options](voice.md). The installation and each component have separate records. Component reports include the component role, recognized version, transferred and expected bytes, last progress time, retry count and available HTTP or transport error category. Local Web status requests that throw or reach 30 seconds also produce a report. No report is created for routine successful polls.

## Privacy and limits

The local SQLite files have no application-level encryption. The store keeps document and generation UUIDs in a separate lookup table in `diagnostics/events.sqlite`. Neither identifier is included in reports for copying or export. [Projection](../core/diagnostics/record.ts) and [Knowledge definitions](../core/knowledge/diagnostics.ts) allow only recognized metadata, environment fields and error codes. Do not pass names, paths, document content or credentials as metadata. Unknown errors use a stage code. Encrypted PDFs may fail before the page count is available.

The store keeps at most 512 reports for up to 168 hours. Older records can be evicted sooner. It coalesces intermediate checkpoints by trace for up to one second. Initial Knowledge records, associations and terminal results attempt a synchronous local write with no lock wait. The store retries failed writes and overlays pending reports on reads. When the main database is locked, the store saves terminal reports and pending document associations in separate tables in `diagnostics/terminal.sqlite`. Startup restores the latest association for each document independently of completion order, even when retries share an index generation. The main database records which association it replayed in the same transaction as the ownership change. If the backup is locked, hourly cleanup retries the deletion. Restarting before cleanup cannot restore the old owner over a newer retry. An expired association cannot expose a superseded attempt. If both files are unwritable, pending data can be lost on exit. A successful `store.clear()` removes reports, associations and checkpoints, and invalidates outstanding traces. A database error can prevent clearing and is reported to the caller. All lookups expire exactly 168 hours after creation, even before cleanup runs.

See the [store tests](../core/diagnostics/store.test.ts), [indexing tests](../core/knowledge/embedding-jobs.test.ts) and [Web controls](../../../web-ui/src/frontend/docs/library.md#diagnostics-and-logs).
