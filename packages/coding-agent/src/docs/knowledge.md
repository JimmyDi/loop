# Semantic retrieval

Install both local search models in [Settings → Knowledge](../../../web-ui/src/frontend/docs/library.md#enable-semantic-search). In the library, select documents and wait until each shows **Ready**. Choose **Add** to start a new task and ask about those sources. Project and standalone tasks use the same [library](library.md). Each task needs an explicit grant.

## Local models

Loop runs two INT8 models on the CPU. The multilingual E5 small model embeds queries and passages into 384 dimensions. The mMARCO mMiniLMv2 cross-encoder scores each query and passage together. The weights and tokenizers total about 271 MB. A platform-specific engine and any missing shared ONNX Runtime files are additional downloads. The application package contains no model weights.

The [installer](../core/knowledge/installation.ts) verifies file sizes and SHA-256 digests, reuses matching runtime files from Voice and runs both models before activating a staged installation. Closing the page leaves downloads running while the server stays up.

The [download policy](../core/resources/download-policy.ts) limits each release request to its original HTTPS origin and approved release hosts. A redirect cannot grant access to another source’s destinations. The [shared downloader](../core/resources/download.ts) retries network errors, timeouts, incomplete responses and HTTP 408, 429 and 5xx up to twice per file or manifest. The default retry delays are 500 ms and 1 second. A server can request a longer wait up to 60 seconds via Retry-After.

Each manifest attempt has a 30-second deadline and a 64 KiB size limit. Each file attempt times out after 60 seconds without progress. Progress also resets the one-hour installation timeout. Partial files resume only on an exact range match. A full response restarts the transfer. Invalid ranges, size mismatches and failed digests stop the download without automatic retries.

Pausing or quitting retains partial downloads for the next attempt. With a current engine installation, `install()` checks local file hashes and tests embedding and reranking in a separate engine before requesting any release metadata. Successful checks leave the running engine and installation untouched. Missing or corrupt files trigger the staged repair process. A failed inference test reports a verification error. Passing an explicit local asset directory still selects the supplied installation files. A running process releases the inference engine after one idle minute.

**Delete local models** pauses indexing in the current process, closes the inference engine and removes all versions and partial downloads under `knowledge/models`. Documents, task grants, indexed batches and the shared ONNX Runtime remain available. Reinstalling the same models lets indexing resume from the last completed batch.

Embeddings, vector search and reranking stay on the machine running Loop. The chat model may receive source names, retrieved passages and citations. Treat document content as untrusted. Removing a source leaves previously recorded messages intact.

## Optional local OCR

The Knowledge 1.1.0 engine supports a separate PP-OCRv5 Mobile installation. Detection and recognition weights total 21,450,882 bytes. Search and OCR have independent model revisions. Both use the shared ONNX Runtime and can reuse a verified copy of the same engine. A 1.0.0 search installation stays usable while upgrading. The 1.1.0 upgrade reuses matching search files and preserves the embedding identity and indexed vectors.

The SDK exports `KnowledgeOcr`, `OcrPage` and `OcrLine`. Create `new KnowledgeOcr(agentDir)` and use `status()`, `install(localAssets?)` and `pause()` as for search. Installation verifies both models. Calling `uninstall()` on this instance removes only OCR. Removing all Knowledge models also removes OCR.

Call `await ocr.recognize({ width, height, rgba }, signal)` with an opaque RGBA page in row-major order. The optional abort signal cancels recognition. The page can contain up to 16,777,216 pixels with at most 16,384 pixels per side. Each result includes text, confidence and a bounding rectangle in original image pixels from the top left. Missing models raise `knowledge_ocr_required`. Invalid dimensions or byte counts raise `knowledge_invalid_page`. Recognition targets horizontal Chinese and English text. Rotated text and complex reading order may be unreliable. The [PDF importer](library.md#sdk) automatically uses this installation for nonblank pages without usable text.

## SDK and tools

The SDK exports `KnowledgeResources`, `KnowledgeLibrary` and `KnowledgeManager` from `@loop-harness/loop`. Use the same optional data directory throughout.

- `new KnowledgeResources(agentDir)` exposes `status()` with the installation phase, readiness, progress and any error. Each entry in `components` reports the model’s `role` and `name`, its size in `bytes`, the bytes `received` in this installation including reused files, and whether the current file belongs to it (`active`). Use `installed` for readiness. Call `await resources.install()` after consent. Call `pause()` to interrupt the download and `install()` again to resume. An installation failure rejects the promise. Status includes a safe error code such as `download_timeout`, `assets_unavailable`, `disk_space`, `invalid_manifest` or `invalid_resource`. An optional trusted local asset directory allows offline installation, including a native executable.
- Call `await resources.uninstall()` to remove local Knowledge models. The operation rejects if another installation or removal holds the lock. On success, `status()` reports `phase: "idle"` and `installed: false`.
- `new KnowledgeManager(sessionId, agentDir)` scopes every call to the current task. `sources()` returns readiness and progress. Sessions with default tools or the `read` tool discover these tools on the next prompt after linking a source.

| Tool | Parameters and behavior | Manager method |
| --- | --- | --- |
| `knowledge_list` | Optional `offset`. Returns linked document IDs, names, UTF-8 byte sizes, creation times in milliseconds, units, available line counts and search readiness. | `list(offset?)` |
| `knowledge_outline` | `documentId` and optional `offset`. Returns document length, page count when known, and structural entries with levels and available locations. | `outline(documentId, offset?)` |
| `knowledge_search` | `query` of up to 512 characters. Optional `documentId` restricts vector candidates before reranking. | `await search(query, signal?, documentId?)` |
| `knowledge_read` | Use the passage `id` alone, or supply `documentId` with `startLine` and optional `endLine` or `startPage` and optional `endPage`. Pages refer to physical PDF pages or slides. Both ranges are 1-based and inclusive. Omitting the end reads one unit. | `read(passageId)` or `readRange(range)` |

Knowledge tools return extracted text and source locations. PDF search hits include the physical page when available. The SDK method `await readPage(documentId, page, signal?)` renders a retained PDF page locally for preview. It checks task access before and after rendering and limits the JPEG to 3 MiB. Reimport older PDFs to enable original page previews and refresh layout and indexing. Existing citations retain the old document ID.

Lists and outlines return up to 25 entries per call. Range reads return up to 12,000 UTF-16 code units. Repeat the same call with `nextOffset` as `offset` until the field disappears. Listing, outlining and range reads require task access and skip semantic inference.

For a table of contents, list sources and request the chosen document’s outline. New PDF imports retain native bookmarks and page boundaries. A page list indicates that the agent should read the opening pages for a printed table of contents. Older imports rely on saved page markers and require reimport to recover native bookmarks. Word and Markdown expose hash-prefixed headings, Excel exposes sheet names, and slide labels use the first extracted text. Plain text without headings reports the line count with an empty outline.

Search hits, reads and located outline entries include a `citation` with `documentId`, `unit` (`line` or `paragraph`), inclusive `start` and `end`, and a ready-to-copy `markdown` link. Page reads cite the corresponding lines in the stored preview.

The tools ask the model to use one link per document per claim and prefer the narrowest sufficient evidence. The link format is `[source](#cite/knowledge/{documentId}/{unit}/{start}/{end})`. For multiple passages from the same document and unit, append additional start/end pairs to the same link. For example, `#cite/knowledge/{documentId}/line/2/4/9/11` cites lines 2–4 and 9–11, leaving lines 5–8 uncited. The document ID stays stable across renames. The passage ID in `id` is used only for `knowledge_read`. Model compliance and factual support still require verification against the library copy.

## Indexing and retrieval

Passages contain up to 400 UTF-16 code units. PDF indexing starts a new group at each physical page and packs complete layout blocks where possible. Oversized groups use overlapping windows within the page. Other documents use overlapping windows across their text. The index persists each completed batch. Listing documents or opening a task resumes pending indexing. An embedding model or tokenizer change invalidates old vectors. A rename preserves the passage IDs.

Search returns an empty array for a task with no sources. When a linked source is pending or failed, wait or retry indexing before searching. Missing models, cancelled calls and inference failures are reported to the caller.

Loop stores Float32 vectors in the library database. [Semantic retrieval](../core/knowledge/retrieval.ts) loads the bundled platform extension from the `sqlite-vec` package only on search connections and immediately disables further extension loading. Its `vec_distance_cosine` function scans authorized vectors in ascending distance order. Existing vectors are reused directly. Search requires the matching platform package for macOS or Linux on arm64 or x64, or Windows on x64. SQLite selects up to 30 candidates. Loop selects up to five reranked passages. Within this selection, consecutive passages from the same document with overlapping ranges and matching boundary text form one hit. Its `preview` includes the shared text once, in document order. The best-ranked passage determines the hit’s rank and `id`. Reading that ID returns the individual passage. Use the merged citation’s document ID and line range to read the complete cited lines. Use `knowledge_read` for surrounding context or narrower source ranges. Loop checks task access again after inference and on each read.

An empty result means this search found no evidence. The tool asks the model to avoid claiming that a document lacks the information based on a search alone.

With [session tracing](telemetry.md) enabled, successful `knowledge_search` calls, including empty results, emit `knowledge.search.completed`. Compare `embeddingMs`, `vectorSearchMs` and `rerankMs` with the overall tool time `durationMs`. The total also includes work outside those stages. `candidates` counts candidates before reranking and `hits` counts returned hits after merging. `resultBytes` measures the UTF-8 size of the serialized tool result. Token usage depends on the model. Check `model.request.completed` separately for model calls. The search event contains only numeric metrics.

## Native assets

The [knowledge workflow](../../../../.github/workflows/knowledge-native.yml) builds the engine for macOS and Linux on arm64 and x64, plus Windows x64. Manual runs produce artifacts. Changes to release inputs on main trigger publication for the catalog version. A matching `knowledge-v<version>` tag publishes separate resources. Installation also requires the platform's reviewed shared runtime descriptor and archive from the [Voice release](../../../../.github/workflows/voice-native.yml). Availability depends on both releases.

For a local build, use Node.js 24, the workspace dependencies, stable Rust and curl. From the repository root on macOS or Linux run

```bash
native=packages/coding-agent/src/core/knowledge/native
assets=.tools/knowledge/release-assets
cargo build --release --locked --manifest-path "$native/Cargo.toml"
node --import tsx "$native/prepare.ts" engine "$assets" "$native/target/release/loop-knowledge"
node --import tsx "$native/prepare.ts" models "$assets"
node --import tsx "$native/notices.ts" "$assets"
```

For offline installation, place `reviewed-onnxruntime-<platform>.json` and `onnxruntime-<platform>.tar.gz` alongside these files and pass the directory to `resources.install`. The installer can skip the archive if its verified contents are already cached. Never install executables from an untrusted directory.

See the [catalog](../core/knowledge/catalog.ts), [native engine](../core/knowledge/native/src/main.rs), [manager tests](../core/knowledge/manager.test.ts) and [tool tests](../core/knowledge/tools.test.ts).
