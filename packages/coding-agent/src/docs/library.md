# Knowledge library

The library starts empty. It contains only documents you create or import and is shared across projects using the same Loop data directory. In the [Web library](../../../web-ui/src/frontend/docs/library.md), users can start a new task with selected documents authorized for retrieval. The library filters documents by name. Task retrieval uses [local semantic search](knowledge.md) over authorized documents.

## SDK

Import `KnowledgeLibrary` from `@loop-harness/loop` and construct it with the optional Loop data directory. Read `KnowledgeLibrary.limits` for the maximum source file size (`uploadBytes`), maximum UTF-8 text size (`documentBytes`), name length (`nameCharacters`) and document count per selection (`documents`).

- `await importFile(name, bytes, signal)` takes an async iterable of byte chunks. It reads UTF-8 text, PDF text layers, DOCX paragraphs, XLSX cells and PPTX slides. The filename selects the reader. Binary input streams to a temporary file that Loop removes after parsing or cancellation.
- `add(name, text)` stores nonempty text and returns a stable ID. `await importWord(name, bytes, signal)` extracts DOCX text with the existing [Word reader](tools.md). The temporary archive is removed after extraction. Each import creates a new entry, even for matching names.
- `list(search?)` returns all matching documents, newest first. Metadata includes the UTF-8 text size and creation time in milliseconds. Searches match a name substring.
- `page({ search, ascending, limit, cursor })` returns `documents`, `total`, `pageSize` and an optional `nextCursor`. Calling `page()` without arguments returns up to 50 documents, newest first. Set `ascending` to `true` for oldest first. Documents created in the same millisecond are ordered by insertion. Pass `nextCursor` as `cursor` to continue, and start over when changing the search or sort order. Totals reflect the current matches on each request. An invalid cursor or a limit outside the integer range 1–500 throws.
- `indexStatuses(ids)` accepts 1–500 document IDs. It returns `id`, `ready` and optional `embedding` progress for existing documents. Match results by ID. Reading a page or checking progress can resume interrupted indexing when models are installed.
- `open(id)` returns the name and text without changing document metadata, or undefined for an unknown ID. `rename(id, name)` preserves the ID and returns whether the entry existed.
- `remove(ids)` deletes the documents, their search entries and task links. A batch accepts 1–500 IDs.

The library stores plain text in `knowledge/library.db` without encryption. Names are limited to 240 characters and cannot contain path separators. Each source file can contain up to 1 GiB. Created or extracted text must fit within 20 MiB, including page, sheet and slide labels. The Office readers allow up to 10,000 ZIP entries. DOCX body XML is limited to 40 MiB for Knowledge. XLSX and PPTX readers process up to 1 GiB of decompressed XML in total. Invalid content and storage failures throw.

## Task sources

Use the same Loop data directory for the library and session. The host is responsible for choosing the authorized session ID, available as `session.sessionId`.

- `await addSources(sessionId, ids, signal?)` requires installed models and grants access to 1–500 document IDs atomically. Repeated selections reuse the same document index. The SDK waits for embeddings by default. A failed or cancelled selection before commit grants no new access. Pass `"background"` as the fourth argument to commit the text and links first, as in `await library.addSources(sessionId, ids, signal, "background")`.
- `sources(sessionId)` lists each linked document's ID, current name and `ready` flag. A rename updates indexed titles and preserves passage IDs. Text documents use line numbers and Word documents use paragraph numbers.
- `removeSources(sessionId, ids?)` revokes access to selected documents or all links for the task when IDs are omitted. Cached passages remain available for reuse. `moveSources(from, to)` transfers links when the local Web client switches the project of an unsent draft.

The Web app indexes documents in the background. Both document lists and task sources report completed and total passage counts in `embedding.done` and `embedding.total`. If `embedding.failed` is true, call `retryIndex(id)` or add the source again to retry missing batches. Removing a link preserves the shared index. Deleting a document cancels pending work and revokes all its links. Deleting a saved Web task removes its links. Previously sent attachments and messages remain in history.

See the [library](../core/knowledge/library.ts), [indexing](../core/knowledge/library-sources.ts) and [task isolation tests](../core/knowledge/library-sources.test.ts).
