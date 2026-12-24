# Semantic retrieval

Install both local search models in [Settings → Knowledge](../../../web-ui/src/frontend/docs/library.md#enable-semantic-search). In the library, select documents and wait until each shows **Ready**. Choose **Add** to start a new task and ask about those sources. Project and standalone tasks use the same [library](library.md). Each task needs an explicit grant.

## Local models

Loop runs two INT8 models on the CPU. The multilingual E5 small model embeds queries and passages into 384 dimensions. The mMARCO mMiniLMv2 cross-encoder scores each query and passage together. The weights and tokenizers total about 271 MB. A platform-specific engine and any missing shared ONNX Runtime files are additional downloads. The application package contains no model weights.

The [installer](../core/knowledge/installation.ts) verifies file sizes and SHA-256 digests, reuses matching runtime files from Voice and runs both models before activating a staged installation. Closing the page leaves downloads running while the server stays up.

The [download policy](../core/resources/download-policy.ts) limits each release request to its original HTTPS origin and approved release hosts. A redirect cannot grant access to another source’s destinations. The [shared downloader](../core/resources/download.ts) retries network errors, timeouts, incomplete responses and HTTP 408, 429 and 5xx up to twice per file or manifest. The default retry delays are 500 ms and 1 second. A server can request a longer wait up to 60 seconds via Retry-After.

Each manifest attempt has a 30-second deadline and a 64 KiB size limit. Each file attempt times out after 60 seconds without progress. Progress also resets the one-hour installation timeout. Partial files resume only on an exact range match. A full response restarts the transfer. Invalid ranges, size mismatches and failed digests stop the download without automatic retries.

Pausing or quitting retains partial downloads for the next attempt. With an existing installation, `install()` checks local file hashes and tests embedding and reranking in a separate engine before requesting any release metadata. Successful checks leave the running engine and installation untouched. Missing or corrupt files trigger the staged repair process. A failed inference test reports a verification error. Passing an explicit local asset directory still selects the supplied installation files. A running process releases the inference engine after one idle minute.

**Delete local models** pauses indexing in the current process, closes the inference engine and removes all versions and partial downloads under `knowledge/models`. Documents, task grants, indexed batches and the shared ONNX Runtime remain available. Reinstalling the same models lets indexing resume from the last completed batch.

Embeddings, vector search and reranking stay on the machine running Loop. The chat model may receive source names, retrieved passages and citations. Treat document content as untrusted. Removing a source leaves previously recorded messages intact.

## SDK and tools

The SDK exports `KnowledgeResources`, `KnowledgeLibrary` and `KnowledgeManager` from `@loop-harness/loop`. Use the same optional data directory throughout.

- `new KnowledgeResources(agentDir)` exposes `status()` with the installation phase, readiness, progress and any error. Each entry in `components` reports the model’s `role` and `name`, its size in `bytes`, the bytes `received` in this installation including reused files, and whether the current file belongs to it (`active`). Use `installed` for readiness. Call `await resources.install()` after consent. Call `pause()` to interrupt the download and `install()` again to resume. An installation failure rejects the promise. Status includes a safe error code such as `download_timeout`, `assets_unavailable`, `disk_space`, `invalid_manifest` or `invalid_resource`. An optional trusted local asset directory allows offline installation, including a native executable.
- Call `await resources.uninstall()` to remove local Knowledge models. The operation rejects if another installation or removal holds the lock. On success, `status()` reports `phase: "idle"` and `installed: false`.
- `new KnowledgeManager(sessionId, agentDir)` reads the grants for that session. `sources()` returns readiness and progress. `await search(query, signal?)` takes a nonempty query of up to 512 characters. `read(passageId)` returns the full authorized passage or undefined when it is unavailable. Pass the opaque string ID unchanged.
- Sessions with default tools or the `read` tool discover `knowledge_search` and `knowledge_read` on the next prompt after linking a source. The tools return the document name in `path`, a stable `documentId`, and 1-based `line` and `last` values in the indicated `unit`. Each tool result also includes a `citation` object with `documentId`, `unit` (`line` or `paragraph`), inclusive `start` and `end`, and a ready-to-copy `markdown` link.

The tools instruct the model to place `citation.markdown` after each supported claim. The link format is `[source](#cite/knowledge/{documentId}/{unit}/{start}/{end})`. Each link identifies one retrieved passage. The document ID stays stable across renames. The passage ID in `id` is used only for `knowledge_read`. Model compliance and factual support still require verification against the library copy.

## Indexing and retrieval

New documents are split into overlapping passages of up to 400 UTF-16 code units. The index persists each completed batch. Listing documents or opening a task resumes pending indexing. An embedding model or tokenizer change invalidates old vectors. A rename preserves the passage IDs.

Search returns an empty array for a task with no sources. When a linked source is pending or failed, wait or retry indexing before searching. Missing models, cancelled calls and inference failures are reported to the caller.

Loop stores Float32 vectors in the library database. For each query, a [TypeScript function](../core/knowledge/similarity.ts) computes cosine similarity for authorized passages using Node's built-in SQLite API. The scan takes time proportional to the number of authorized vectors and requires no SQLite extension. SQLite selects up to 30 candidates. The local reranker scores them and Loop returns up to five previews. Loop checks task access again after inference and on each read.

## Native assets

The [knowledge workflow](../../../../.github/workflows/knowledge-native.yml) builds the engine for macOS and Linux on arm64 and x64, plus Windows x64. Manual runs produce artifacts. A matching `knowledge-v<version>` tag publishes separate resources. Installation also requires the platform's reviewed shared runtime descriptor and archive from the [Voice release](../../../../.github/workflows/voice-native.yml). Availability depends on both releases.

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
