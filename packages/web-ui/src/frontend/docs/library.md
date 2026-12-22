# Knowledge library

Choose **Knowledge** below **Artifacts** on the local sidebar. Use **New** to write a note or **Upload** to import UTF-8 files, source code and DOCX documents up to 4 MiB each. Loop stores a text copy, including extracted Word content. Layout, images and later changes to the original files are not synchronized.

Filter by name and switch between **Recent** and **My documents**. Select the date header to change sort direction. Click a document to preview its text. Right-click or use the ellipsis to open, copy a local link or rename it. A link requires access to the same local server and data directory. Removing a recent record preserves the document. Deleting from My documents removes the library copy after confirmation.

## Enable semantic search

Choose **Set up models** to see the two local models and their sizes. Choose **Download and install** to start. The models and tokenizers total about 271 MB. Loop also downloads a small engine and reuses a compatible ONNX Runtime installed by Voice. The page shows progress and supports pause, resume and retry. You can leave this page during setup. If a package is unavailable for your platform, creating documents and attaching text copies still work.

After installation, Loop indexes documents locally. The counter shows completed passages out of the total. Choose **Retry** on a failed document to resume. To verify or restore model files, open **Manage models** and choose **Repair installation**.

## Add to task

Hover over a row or select documents and choose **Add to task**. Pick the current task when available or create a new task after configuring a model.

- **As attachment** copies the full text into the draft. Review it before sending. The four-file limit includes existing text attachments. Sending includes the text in the model input and history, subject to context limits.
- **As knowledge source** grants the task access to selected documents. If setup is still needed, install the models in the dialog without losing the selection. Wait for **Ready** before asking about the sources. Links follow an unsent draft when switching projects. Choose **×** in the composer to revoke a link.

The [embedding and reranking models](../../../../coding-agent/src/docs/knowledge.md) run on the local server. Source names and retrieved passages may enter the chat model's context. Deleting a document revokes every task's access. Earlier attachments and conversation history are preserved.

The local-only endpoint `GET /api/knowledge` returns `documents`, `models` and `limits`. The optional `q` parameter filters documents by name using the same search as `KnowledgeLibrary.list`. See the [library routes](../../backend/routes/library.ts) and [SDK](../../../../coding-agent/src/docs/library.md).
