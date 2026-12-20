# Project knowledge

Index a project file or folder once and reuse passages across sessions. In the local Web sidebar, open the project menu, choose **Project knowledge**, enter a project-relative path such as `docs` and choose **Add and index**. Ask about a topic from those files in the next prompt. Review the referenced original before relying on a passage.

For reusable documents selected by hand across projects, see the [knowledge library](library.md).

## Sources and lifecycle

Each path creates one enabled collection. Use **Refresh** after editing or deleting files. Loop checks file hashes, retains unchanged passages and replaces the index in one SQLite transaction after parsing and embedding succeed. A missing source empties its collection on refresh. A failed import or refresh leaves the previous snapshot intact. There is no file watcher. Disable hides a collection from future searches and reads. Remove deletes its index entries and leaves source files intact. Earlier chat messages can still contain excerpts.

Text sources include Markdown, TXT, JSON, YAML and common source code in UTF-8. DOCX uses the existing [Word reader](tools.md). Directory scans use bundled ripgrep with ignore rules, skip hidden files and dependency directories named `node_modules`, and do not follow symlinks. Explicit files can include ignored files. Select only intended sources. Limits are 500 matching files per scan, 4 MiB per file and 5,000 changed passages per update. Empty initial imports are rejected.

## Retrieval

The index lives in a SQLite file under the Loop data directory, keyed by the canonical project path. It stores extracted text and optional vectors locally without encryption. Sessions with default tools or an explicit `read` tool receive the following tools when any collection is enabled at prompt start.

- `knowledge_search({ query })` returns up to five ranked previews with passage IDs, project paths and 1-based start and end locations. The query limit is 512 characters. FTS5 searches segmented file paths and text using BM25.
- `knowledge_read({ id })` returns the complete indexed passage. Passage IDs become unavailable after replacement, removal or disabling. Text locations refer to lines. Word locations count extracted paragraphs and table rows, including line breaks in extracted output. They do not identify rendered pages.

The model is instructed to cite sources. Verify its citations against the current file. Like other tool output, passages can enter session history and the configured chat provider's context.

## Optional hybrid search

For full-text search alone, leave embedding settings unset. To enable semantic retrieval, configure these environment variables on the Loop host before startup and refresh existing collections.

| Variable | Meaning |
| --- | --- |
| `LOOP_EMBEDDING_URL` | Complete OpenAI-compatible embeddings endpoint including the embeddings route. Use HTTPS or loopback HTTP. |
| `LOOP_EMBEDDING_MODEL` | Model ID served by that endpoint. Both URL and model are required. |
| `LOOP_EMBEDDING_API_KEY` | Optional bearer credential supplied through the environment. |

Indexing sends passage text to this service. Searching a matching collection sends the query. The configured service may charge for these requests. The endpoint must return indexed numeric vectors of consistent dimension. Hybrid mode requires the platform package for sqlite-vec. It combines cosine distance and BM25 rankings using reciprocal rank fusion. A changed URL or model uses full text until refreshed. Refreshing without embedding configuration removes saved vectors. Service errors fail the operation.

## SDK

Import `KnowledgeManager` from `@loop-harness/loop` and construct it with the project working directory and optional agent data directory used by the session. Use `list()` to inspect collections, `await add(source)` to obtain an ID, `await refresh(id)` to update, `setEnabled(id, enabled)` to toggle and `remove(id)` to forget an index. Query with `await search(query)` and `read(passageId)`. Asynchronous methods accept an optional final AbortSignal.

See the [manager](../core/knowledge/manager.ts), [index tests](../core/knowledge/manager.test.ts) and [session tool test](../core/knowledge/tools.test.ts).
