# Knowledge library

Choose **Knowledge** below **Artifacts** on the local sidebar. The back arrow next to the title returns to the current chat. **New** and **Upload** stay disabled until both local search models are ready. When setup is required, the empty library shows a book icon and setup instructions centered below the table header. Hover anywhere on either button for directions to **Set up** in the top right. You can then use **New** to write a note or **Upload** to import UTF-8 files, source code, PDF, DOCX, XLSX and PPTX. The original file can be up to 1 GiB. Each note or extracted document can contain up to 20 MiB of UTF-8 text. Loop stores the text copy and keeps the original PDF locally for page previews. Deleting a PDF or cancelling its import batch also removes the retained file.

For scanned PDFs, install **OCR (optional)** in **Settings → Knowledge**. The two models total about 21.45 MB. Loop reads native text first, skips blank pages and recognizes Chinese and English on pages without readable text. Images on a page that also contains selectable text may be missed. If OCR is missing, choose **Set up OCR**, install it and upload the PDF again. No partial document is saved on failure.

The **Processing** dialog shows up to five files at a time. Scroll to see the rest. A green check means the file was imported. Search indexing continues separately. A spinner marks the active file. During OCR the filename is followed by the current PDF page and total page count. Failed files show a red cross and the error beside the filename. Other files continue after a failure. **Import results** shows the number of files imported and any failures. **Confirm** closes the results. During processing, **Cancel** stops the queue and removes every document added by this batch, including completed imports. Retry cancellation if cleanup fails. Recognition runs on the local server. Interrupted jobs cannot resume after a server restart. Removing OCR from its own step keeps search models and indexed text available.

Excel imports include worksheet names, cell addresses and stored values, with the formula as a fallback. PowerPoint imports follow slide order. Citations point to lines in the text preview, which includes page, worksheet or slide headings. Layout, images and later changes to the original files are not synchronized.

The table shows 50 documents per page, newest first. On wide screens, drag the right edge of **Name**, **Search status**, **Created** or **Size** to resize that column. You can also focus a divider and use the left and right arrows for 10-pixel steps or Home and End for the minimum and maximum widths. Loop saves these widths locally, separately from Artifacts. Scroll horizontally if the columns exceed the available space. At 640 pixels of available table width or less, Loop uses a compact layout with the creation time, size and dividers hidden. Use the arrows at the bottom right to move between pages. The header and page controls stay in view while the table renders rows near the viewport. Filtering by name or reversing the order with **Created** returns to the first page.

**Select all on this page** includes rows outside the viewport. Turning the page, changing the search or reversing the sort clears your selection. Deleting the last document on the final page returns you to the previous page.

Click a document to preview its text. Right-click or use the ellipsis to open or rename a document. **Copy link** copies a local link to the clipboard and shows a message only if copying fails. A link requires access to the same local server and data directory. Choose **Delete document** from a row menu or **Delete** in the toolbar and confirm to remove the library copies.

## Enable semantic search

Open **Settings → Knowledge** below **Voice**, or select **Set up** on the right of the Knowledge header. A red exclamation mark appears beside the link if setup is required or the last installation failed. Opening [Knowledge settings](../components/settings/KnowledgeSettings.tsx) only checks the installation status. Click the download icon beside **Search models** to install both the embedding and reranking models. The models and tokenizers total about 271 MB. Loop also downloads a small engine and reuses a compatible ONNX Runtime installed by Voice when available.

Each model has a progress indicator. Click the info button beside its size to see the full model name. Step 1 shows a red icon and error message immediately after the action buttons if setup fails. Download progress appears only in the model rings. The action icon changes to pause, resume or retry as needed. You can close Settings while the download continues. Loop retries temporary download failures up to twice and keeps partial files for the next attempt. Settings distinguishes a timeout from an unavailable package, insufficient disk space or a failed file check. Loop tests both models before enabling document imports and search. After installation, click **Repair installation** to check local files and test both models. This works offline when the installation is intact. If files are missing or corrupt, Loop requests release information and downloads the replacements it needs.

Once both models are ready, click the trash icon **Delete local models** beside the repair icon to immediately remove all local Knowledge model versions and partial downloads. Loop keeps your documents, task links, saved indexes and the ONNX Runtime shared with Voice. Click the download icon to reinstall both models and resume indexing.

If the models become unavailable, you can still open, rename and delete existing documents. If setup is required while saving a new document, the dialog keeps your draft open so you can complete setup and retry.

After installation, Loop indexes documents locally and the setup link disappears. The document counter shows completed passages out of the total. Choose **Retry** on a failed document to resume.

## Add to task

Wait until all selected documents show **Ready**. Then choose **Add** for selected documents or **Add to new task** from a row or document preview. Loop opens a new draft with the documents linked as knowledge sources. The current draft stays unchanged. As with **New task** in the sidebar, Loop selects the active project if it is accessible and **No project** otherwise. **Add** requires both search models. If needed, choose **Set up** and return to the library after installation.

Links follow an unsent draft when switching projects. The composer shows only sources added to the current draft. A book icon before each filename identifies knowledge sources in the composer and sent messages. Choose **×** before sending to revoke a link. Once Loop accepts the message, the chips move above it in chat. They show the names saved at send time. The task retains access for follow-up questions without repeating the chips. If sending fails, the chips stay in the draft.

The [embedding and reranking models](../../../../coding-agent/src/docs/knowledge.md) run on the local server. Source names and retrieved passages may enter the chat model's context. Deleting a document revokes every task's access. Conversation history is preserved.

## Check a citation

Select a citation chip in a local assistant reply to open the source and highlight the cited range in the side panel. PDF chips show the filename and physical page numbers when the stored document has page boundaries. These numbers count from the first PDF page and may differ from printed page labels. Adjacent links to the same document and unit share one chip. Copying a response combines adjacent source links into a single Markdown link. Overlapping or consecutive ranges merge. Gaps remain explicit, for example **P1, P3**. Hover to preview up to three passages or select a cited passage in the side panel to jump to its text and corresponding original pages. Hover or focus a chip to preview its full filename, range and highlighted passage with nearby text. Press Escape to dismiss the preview. Long passages are shortened in the preview. The preview shows a single line such as **Line 3** or a range such as **Lines 3-6**. For Word documents, the numbers refer to lines in the extracted text. Selecting another citation for the same document moves the highlight in the existing tab.

For newly imported PDFs, choose **Original page** in the side panel to view the physical page. Use the page controls to move within a multi-page citation. Choose **Extracted text** to return to the highlighted lines. This preview renders locally. Knowledge tools use extracted text and local OCR results. Reimport older PDFs and attach the new copy to enable original page previews.

Loop resolves [structured citations](../../../../coding-agent/src/docs/knowledge.md#sdk-and-tools) by document ID among the current task’s sources. Renaming a document or adding another document with the same name preserves the link. Invalid references and references to unlinked documents have no Knowledge action. Older filename and location text remains readable as written.

## Local API

- `POST /api/sessions/:id/knowledge` with `{"action":"add","ids":["document-id"]}` requires both models and a ready index for every selected document. If a document is missing or unready, the server returns HTTP 409 (`knowledge_not_ready`) and links none of the selection.

- `POST /api/sessions/:id/knowledge` with `{"action":"open","id":"document-id"}` returns the linked document as text. Missing or unlinked sources return HTTP 404. Remote clients receive HTTP 403.

- `POST /api/sessions/:id/knowledge` with `{"action":"page","id":"document-id","page":1}` returns one linked PDF page as a base64 JPEG. Pages are 1-based. This route is local only.

- `GET /api/knowledge` returns `documents`, `total`, `pageSize`, optional `nextCursor`, `models` and `limits`. Use `q` for a name substring, `order=asc` or `order=desc` for creation order and `limit` for page size (1–500, default 50). Send the previous response’s `nextCursor` as `cursor` for the next page. Invalid order, limit or cursor values return HTTP 400.
- `POST /api/knowledge` with `{"action":"indexStatus","ids":["document-id"]}` returns only the requested documents’ IDs and indexing states. The table checks pending documents on the current page every 1.5 seconds and stops polling each document when it finishes or fails. Progress updates preserve the selection and scroll position.
- `GET /api/knowledge/models?group=ocr` returns the optional OCR model status. Send `POST /api/knowledge` with `"group":"ocr"` and an action of `installModels`, `pauseModels` or `uninstallModels` to manage OCR separately.
- During installation, `GET /api/knowledge/models` reports download progress. When installation finishes, the table reloads the current page.
- Send `POST /api/knowledge` with `{"action":"uninstallModels"}` to delete local models and return the updated model status. A concurrent installation or removal returns HTTP 409. Remote clients receive HTTP 403.
- `POST /api/knowledge/upload?name=guide.pdf` streams a local file as `application/octet-stream` with both models ready. Oversized uploads or text return HTTP 413. Documents without extractable text return HTTP 422.
- For a cancellable batch, send a `POST /api/knowledge/upload?batch=start` request. Use the returned batch key in place of start and POST one file at a time with its name. GET returns the current OCR page and page count in `progress` when available. PUT releases the rollback list. DELETE stops the current upload and removes this batch’s document IDs. The server keeps the list in memory for one hour between requests. Restarting the server discards the list.
- Append `&progress=1` to the upload URL to receive `{job, page, total}` once OCR starts. Poll `GET /api/knowledge/upload?job=<job>` until it returns `{id}` or an error. Use `DELETE` at the same URL to cancel. Results expire one minute after completion. Files that need no OCR return `{id}` directly.
- `POST /api/knowledge` actions `create` and `word` require `models.installed` to be true and `models.phase` to be `idle`. Otherwise the server returns HTTP 409 (`knowledge_models_required`) without adding the document.

See the [library routes](../../backend/routes/library.ts) and [SDK](../../../../coding-agent/src/docs/library.md).

## Diagnostics

In the local Web or Desktop import dialog, choose a failed file, review the suggested action and expand **Details**. **Copy diagnostics** copies one plain-text report. If clipboard access fails, copy the selected text manually. Retrying an upload starts a new import. After a lost response, check the library first to avoid duplicates. Click a failed filename to select its report. In the library, choose **Details** beside a failed index to reopen its current report, even after changing pages or leaving the view. Retrying indexing reuses the stored document and starts a separate trace. A missing, superseded or expired report is unavailable.

Local uploads and retries return the actual trace ID and, when assigned, the index generation in `attempt`. Errors can include a redacted `diagnostic` summary even when storage is unavailable. Send `POST /api/diagnostics/current` with `documentId` and an optional `expected` object containing `traceId` and the known `generation`. The [local route](../../backend/routes/diagnostics.ts) returns the matching record or `null`. Remote requests receive HTTP 403. Document IDs and generations stay out of reports.

An indexing failure counts as a saved document with a separate indexing failure. Retry indexing to process the stored copy. Imports that fail before a document is saved have a history entry in Settings without a filename.

Open **Settings → Diagnostics** to see the newest failures first. Use **Refresh** to reload records. Choose the time range, module and result. Select a record to see its fields and values side by side. Narrow layouts show each value below its field name. Choose **Copy** in the upper-right corner to copy the entire report as plain text. A checkmark and **Copied** confirm success for three seconds. The list shows ten matching records at a time. Choose **Show more** for older matches. If filters hide all records, **Show all records** resets them. Only failures and interruptions survive a restart. Running tasks keep temporary recovery checkpoints.

Choose **Export** to download all matching records, including those beyond the visible page, as a UTF-8 JSON Lines file. Each line contains one redacted JSON object in server order. The browser requests `loop-diagnostics.jsonl`. Check the browser download status for completion. On supported macOS Desktop windows, Loop saves a uniquely named `.jsonl` file directly to Downloads and reports the outcome. A failed native save never starts a browser download. If the export exceeds 1 MiB, narrow the filters and retry.

**Clear all** permanently deletes all local diagnostics, including records hidden by filters. Choose **Cancel** or close the dialog to keep the records. After confirmation, the controls are disabled until the operation finishes. If clearing fails, the dialog stays open so you can retry.

By default, `GET /api/diagnostics` returns report fields in export order. Web requests `GET /api/diagnostics?revision=1` to include the current revision on each row. Add `&id=<traceId>` to check one record.

Before copying, offering manual text or exporting, the page checks the selected records against the local service. Index failure details also check the document’s current attempt. A server-issued `revision` changes after clearing or restarting and stays out of copied and exported reports. A changed, cleared or unverifiable record shows **Expired**. Refresh to load available records. Open reports and manual text listen for clear notifications and recheck periodically. If disk writes fail, the running service can still verify its in-memory reports.

[Local records](../../../../coding-agent/src/docs/diagnostics.md) expire 168 hours after creation or earlier when the 512-record limit is exceeded. Clearing history also invalidates open details and pending exports in other windows. If any selected report expires while saving, refresh the list and export again. No report is sent automatically. Review system and file metadata before sharing. Clipboard copies and saved files are outside this retention policy. If the local service is unavailable the dialog may have only the client-side error and file metadata.
