# Knowledge library

Choose **Knowledge** below **Artifacts** on the local sidebar. The back arrow next to the title returns to the current chat. **New** and **Upload** stay disabled until both local search models are ready. When setup is required, the empty library shows a book icon and setup instructions centered below the table header. Hover anywhere on either button for directions to **Set up** in the top right. You can then use **New** to write a note or **Upload** to import UTF-8 files, source code and DOCX documents up to 4 MiB each. Loop stores a text copy, including extracted Word content. Layout, images and later changes to the original files are not synchronized.

The table shows 50 documents per page, newest first. On wide screens, the columns stay grouped on the left with the row menu beside the file size. At 640 pixels of available table width or less, the creation time and size are hidden. Use the arrows at the bottom right to move between pages. The header and page controls stay in view while the table renders rows near the viewport. Filtering by name or reversing the order with **Created** returns to the first page.

**Select all on this page** includes rows outside the viewport. Turning the page, changing the search or reversing the sort clears your selection. Deleting the last document on the final page returns you to the previous page.

Click a document to preview its text. Right-click or use the ellipsis to open or rename a document. **Copy link** copies a local link to the clipboard and shows a message only if copying fails. A link requires access to the same local server and data directory. Choose **Delete document** from a row menu or **Delete** in the toolbar and confirm to remove the library copies.

## Enable semantic search

Open **Settings → Knowledge** below **Voice**, or select **Set up** on the right of the Knowledge header. A red exclamation mark appears beside the link if setup is required or the last installation failed. Opening [Knowledge settings](../components/settings/KnowledgeSettings.tsx) only checks the installation status. Click the download icon beside **Search models** to install both the embedding and reranking models. The models and tokenizers total about 271 MB. Loop also downloads a small engine and reuses a compatible ONNX Runtime installed by Voice when available.

Each model has a progress indicator. Click the info button beside its size to see the full model name. During a download or while paused, the progress line shows the amount received and the total size, including the engine and any missing runtime. The action icon changes to pause, resume or retry as needed. You can close Settings while the download continues. Loop retries temporary download failures up to twice and keeps partial files for the next attempt. Settings distinguishes a timeout from an unavailable package, insufficient disk space or a failed file check. Loop tests both models before enabling document imports and search. After installation, click **Repair installation** to check local files and test both models. This works offline when the installation is intact. If files are missing or corrupt, Loop requests release information and downloads the replacements it needs.

Once both models are ready, click the trash icon **Delete local models** beside the repair icon to immediately remove all local Knowledge model versions and partial downloads. Loop keeps your documents, task links, saved indexes and the ONNX Runtime shared with Voice. Click the download icon to reinstall both models and resume indexing.

If the models become unavailable, you can still open, rename, delete and attach existing documents as text copies. If setup is required while saving a new document, the dialog keeps your draft open so you can complete setup and retry.

After installation, Loop indexes documents locally and the setup link disappears. The document counter shows completed passages out of the total. Choose **Retry** on a failed document to resume.

## Add to task

Hover over a row to add one document. The toolbar shows the selection count on the left and the search field on the right. On narrow screens, search fills the row below the buttons. **Add** and **Delete** stay visible beside **New** and **Upload** and become available when you select documents. Choose **Add** to pick the current task when available or create a new task after configuring a model.

- **As attachment** copies the full text into the draft. Review it before sending. The four-file limit includes existing text attachments. Sending includes the text in the model input and history, subject to context limits.
- **As knowledge source** grants the task access to selected documents. If setup is still needed, follow the link to **Settings → Knowledge**. Close Settings to return to the dialog with the same documents and mode selected. Wait for **Ready** before asking about the sources. Links follow an unsent draft when switching projects. Choose **×** in the composer to revoke a link.

The [embedding and reranking models](../../../../coding-agent/src/docs/knowledge.md) run on the local server. Source names and retrieved passages may enter the chat model's context. Deleting a document revokes every task's access. Earlier attachments and conversation history are preserved.

## Local API

- `GET /api/knowledge` returns `documents`, `total`, `pageSize`, optional `nextCursor`, `models` and `limits`. Use `q` for a name substring, `order=asc` or `order=desc` for creation order and `limit` for page size (1–500, default 50). Send the previous response’s `nextCursor` as `cursor` for the next page. Invalid order, limit or cursor values return HTTP 400.
- `POST /api/knowledge` with `{"action":"indexStatus","ids":["document-id"]}` returns only the requested documents’ IDs and indexing states. The table checks pending documents on the current page every 1.5 seconds and stops polling each document when it finishes or fails. Progress updates preserve the selection and scroll position.
- During installation, `GET /api/knowledge/models` reports download progress. When installation finishes, the table reloads the current page.
- Send `POST /api/knowledge` with `{"action":"uninstallModels"}` to delete local models and return the updated model status. A concurrent installation or removal returns HTTP 409. Remote clients receive HTTP 403.
- `POST /api/knowledge` actions `create` and `word` require `models.installed` to be true and `models.phase` to be `idle`. Otherwise the server returns HTTP 409 (`knowledge_models_required`) without adding the document.

See the [library routes](../../backend/routes/library.ts) and [SDK](../../../../coding-agent/src/docs/library.md).
