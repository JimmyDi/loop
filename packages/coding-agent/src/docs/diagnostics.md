# Local diagnostics

The local Web service owns one diagnostic store per Loop data directory. Knowledge uploads, explicit index retries and local voice installations can report failures without sending data to a remote service. Remote clients cannot query or clear this history.

## SDK lifecycle

Import `DiagnosticStore` from `@loop-harness/loop` and pass an isolated data directory to the constructor. Use one owner per directory. Without a directory, summaries and associations stay in memory and no worker starts.

A file-backed store uses one Node.js worker thread for startup reads, JSON parsing and serialization, directory and file operations, rotation and cleanup. The main thread collects events and serves `list()` and `current()` synchronously from the in-memory index. The packaged worker entry `diagnostics-worker.js` must stay beside the compiled modules when deploying the SDK.

- Use `await store.maintain()` before accepting imports to finish the initial recovery attempt and start hourly maintenance. An unfinished attempt from a previous run becomes an interrupted failure. Attempts started during recovery stay active.
- `await store.ready()` waits for already queued work, including the startup read. It does not start maintenance or force a buffered batch to disk. Until the first read completes, queries may show only new attempts. If disk access fails, pending writes and hourly maintenance retry. The store keeps collecting live reports in memory.
- `await store.clear()` waits for the worker to remove stored diagnostics. An unsuccessful clear rejects. A successful clear prevents earlier queued work from restoring deleted reports.
- Stop submitting events and use `await store.close()` to stop timers, attempt the final flush and terminate the worker before reopening the directory. Closing is idempotent.

Call `store.start({ type: "pdf", bytes: size })` before validation. Pass a fresh trace as the last argument to each [importFile, importWord or retryIndex](library.md) call. The store replaces a client trace ID that is still in use or cannot yet be checked during startup. Once the old record reaches 168 hours, a new attempt can reuse the ID even before the next cleanup. Call `trace.fail(error)` on outer validation or scheduling errors. The first terminal result wins for each import. An explicit batch rollback marks a removed document as cancelled with code `rolled_back`, even if indexing already finished. Invalid UTF-8 fails during parsing. Concurrent retries can share embedding work while each trace tracks the current stage and result separately.

## Finding an attempt

- `trace.summary()` returns a sanitized snapshot even when storage fails. A cleared or expired trace returns `undefined`.
- `store.list(traceId?)` returns unexpired reports, newest first. Times are Unix milliseconds. Stage durations accumulate across OCR pages and embedding batches. Unreached stages stay unstarted on failure and become skipped on success.
- `store.current(documentId)` returns the latest associated attempt independently of list pagination. The library registers the document and index generation when scheduling work. A newer tracked retry replaces the association immediately, including while running. Finishing an older attempt cannot replace it. Operations without a trace do not update this mapping.
- `store.current(documentId, { traceId })` checks that a known attempt is still current. A caller with the index generation can also supply `generation`. Every supplied field must match. A missing, mismatched or expired association returns `undefined`. Before a document exists, use the trace directly.

## Reading a report

Schema version 1 records the module, trace ID, runtime versions, elapsed time, stage timings, result and recognized cause codes. Unknown exceptions fall back to a stage code. An interrupted trace has result `failed` and code `interrupted`. A user abort has result `cancelled`.

New failures can include these optional fields. Older records retain only the information originally captured.

- `exceptions` follows nested causes and aggregate errors. Each entry includes a safe error type, a message, available code and up to 12 stack locations. The optional `parent` is the zero-based index of the enclosing error. A repeated exception object appears once, including in a cycle.
- `resources` captures process RSS, used JavaScript heap and free system memory in MiB at failure. A file-backed store can also supply the worker’s latest data-volume free space and sample time. Check `diskSampledAt` before interpreting `diskFreeMiB`. The sample can predate a long-running operation.

For Knowledge, distinguish validation, upload, parsing, OCR, storage, chunking, embedding and index writes. PDFs can include parser version, encryption status, page count and the page active at failure. The optional `pdfStep` identifies the active operation at failure. `pdfTimings` sums milliseconds across pages for opening, metadata, page loading, text extraction, rendering, OCR recognition, layout and bookmarks. A successful upload can still have a later indexing failure. Retry the index for that document.

For Voice, pass the store in the optional `diagnostics` field of [installation options](voice.md). Each component’s `parentTraceId` links it to the installation record. Network events on the installation record describe manifest discovery. Component reports include the component role, recognized version, transferred and expected bytes, last progress time, retry count and available HTTP or transport error category. Local Web status requests that throw or reach 30 seconds also produce a report. No report is created for routine successful polls.

The transfer timeline retains up to 32 recent events per record. It includes requests, response headers, errors, planned retry delays and sampled progress. Progress is sampled on callbacks about five seconds apart. Consecutive samples share one slot. Component speed averages newly transferred bytes over elapsed time, including waits. Idle time measures time since the last byte increase or the start of monitoring.

Network timings cover observed DNS, TCP, TLS and response header waits in milliseconds. The failed phase includes the time spent waiting until the error. A body error measures elapsed time since reading began. A reused connection may only report time from request to headers. Unobserved connection timings are omitted.

## Daily files and retention

The data directory defaults to `.loop` in the user's home directory. Set `LOOP_DATA_DIR` to change it. Queries read an in-memory index of all outcomes. Successes, cancellations and rollbacks are available until expiration, clearing or restart. They never enter the daily failure log.

The store batches changes for one second. It asynchronously appends redacted failures to `diagnostics/YYYY-MM-DD.jsonl` using the UTC date of failure. Finishing or cancelling before the first batch needs no recovery file. A retry replaces the previous document association even if it succeeds. The earlier failure remains in history until it expires or is cleared.

For running attempts, `diagnostics/pending.json` holds only the trace ID, optional parent trace ID, module, creation time, current stage and optional hashed associations. The store replaces this file only when the checkpoint set changes. Download progress alone does not trigger a rewrite. At the next flush the store removes finished attempts and deletes the file when it becomes empty. On startup, `maintain()` converts remaining checkpoints to `interrupted` failures. Recovery cannot reconstruct exception details, resource samples, page numbers, transfer statistics, environment details or timings. A failure already recorded for the same attempt takes precedence over a leftover checkpoint.

The store retries failed writes from memory. Crashes and disk errors can lose unflushed updates or leave a stale checkpoint that appears as an interruption. At startup the worker reads each retained daily file in chunks from the first line to the last, skipping malformed records. Maintenance drops old success and cancellation snapshots from earlier JSONL files.

Records expire exactly 168 hours after creation. There is no daily or total record count limit. Memory and disk usage grow with activity during this window. Startup and hourly maintenance remove expired reports and compact superseded failures. Compaction replaces each affected day using a temporary file. A successful `store.clear()` removes the daily files and temporary checkpoints, discards queued writes and invalidates outstanding traces. A file error can prevent clearing and is reported to the caller. Earlier development builds used SQLite. Loop leaves those databases untouched, including when clearing JSONL history.

## Privacy

The daily files and temporary checkpoints are plaintext. [Projection](../core/diagnostics/record.ts) and [Knowledge definitions](../core/knowledge/diagnostics.ts) allow only recognized fields and codes. [Exception filtering](../core/diagnostics/causes.ts) keeps fixed messages or code descriptions and replaces unrecognized free text with `[redacted]`. Stack locations contain fixed module labels and line and column numbers. File paths, function names, request URLs, headers and document text are excluded. Do not pass names, paths, document content or credentials as metadata. Unknown errors use a stage code. Encrypted PDFs may fail before the page count is available.

The local `links` field stores SHA-256 digests of document and generation UUIDs to restore the current attempt across restarts. Links are excluded from displayed, copied and exported reports. Use the filtered export when sharing diagnostics.

See the [store tests](../core/diagnostics/store.test.ts), [indexing tests](../core/knowledge/embedding-jobs.test.ts) and [Web controls](../../../web-ui/src/frontend/docs/library.md#diagnostics).
