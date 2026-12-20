# Knowledge library

The library stores reusable document text under the Loop data directory. It is shared across projects using that directory. The [Web library](../../../web-ui/src/frontend/docs/library.md) lets users choose which documents to attach. Project retrieval tools only search [project indexes](knowledge.md). Library search uses SQLite full-text search without contacting an embedding provider.

## SDK

Import `KnowledgeLibrary` from `@loop-harness/loop` and construct it with the optional Loop data directory.

- `add(name, text)` stores nonempty text and returns a stable ID. `await importWord(name, bytes, signal)` extracts DOCX text with the existing [Word reader](tools.md). The temporary archive is removed after extraction. Each import creates a new entry, even for matching names.
- `list(search?)` returns metadata including the UTF-8 text size, creation time and last viewed time in milliseconds. Searches match a name substring or up to 16 segmented text terms. New entries start in Recent.
- `open(id)` updates the last viewed time and returns the name and text, or undefined for an unknown ID. `rename(id, name)` preserves the ID and returns whether the entry existed.
- `remove(ids, true)` clears viewing history. `remove(ids, false)` deletes the documents and their search entries. A batch accepts 1–500 IDs.

The library stores plain text in `knowledge/library.db` without encryption. Names are limited to 240 characters and cannot contain path separators. Each input and extracted text must fit within 4 MiB. Invalid content and storage failures throw. Deleting a document leaves existing attachment copies intact.

See [implementation](../core/knowledge/library.ts) and [tests](../core/knowledge/library.test.ts).
