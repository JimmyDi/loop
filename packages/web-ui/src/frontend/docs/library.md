# Knowledge library

Choose **Knowledge** below **Artifacts** on the local sidebar. The back arrow next to the title returns to the current chat. **New** and **Upload** stay disabled until both local search models are ready. When setup is required, the empty library shows a book icon and setup instructions centered below the table header. Hover anywhere on either button for directions to **Set up** in the top right. You can then use **New** to write a note or **Upload** to import UTF-8 files, source code, PDF, DOCX, XLSX and PPTX. The original file can be up to 1 GiB. Each note or extracted document can contain up to 20 MiB of UTF-8 text. Loop stores the text copy.

PDF pages need a text layer. Run OCR on scanned documents before import. Excel imports include worksheet names, cell addresses and stored values, with the formula as a fallback. PowerPoint imports follow slide order. Citations point to lines in the text preview, which includes page, worksheet or slide headings. Layout, images and later changes to the original files are not synchronized.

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

Select a citation chip in a local assistant reply to open the source and highlight the cited range in the side panel. Chips show the filename only. Hover or focus a chip to preview its full filename, range and highlighted passage with nearby text. Press Escape to dismiss the preview. Long passages are shortened in the preview. The preview shows a single line such as **Line 3** or a range such as **Lines 3-6**. For Word documents, the numbers refer to lines in the extracted text. Selecting another citation for the same document moves the highlight in the existing tab.

Loop resolves [structured citations](../../../../coding-agent/src/docs/knowledge.md#sdk-and-tools) by document ID among the current task’s sources. Renaming a document or adding another document with the same name preserves the link. Invalid references and references to unlinked documents have no Knowledge action. Older filename and location text remains readable as written.

## Local API

- `POST /api/sessions/:id/knowledge` with `{"action":"add","ids":["document-id"]}` requires both models and a ready index for every selected document. If a document is missing or unready, the server returns HTTP 409 (`knowledge_not_ready`) and links none of the selection.

- `POST /api/sessions/:id/knowledge` with `{"action":"open","id":"document-id"}` returns the linked document as text. Missing or unlinked sources return HTTP 404. Remote clients receive HTTP 403.

- `GET /api/knowledge` returns `documents`, `total`, `pageSize`, optional `nextCursor`, `models` and `limits`. Use `q` for a name substring, `order=asc` or `order=desc` for creation order and `limit` for page size (1–500, default 50). Send the previous response’s `nextCursor` as `cursor` for the next page. Invalid order, limit or cursor values return HTTP 400.
- `POST /api/knowledge` with `{"action":"indexStatus","ids":["document-id"]}` returns only the requested documents’ IDs and indexing states. The table checks pending documents on the current page every 1.5 seconds and stops polling each document when it finishes or fails. Progress updates preserve the selection and scroll position.
- During installation, `GET /api/knowledge/models` reports download progress. When installation finishes, the table reloads the current page.
- Send `POST /api/knowledge` with `{"action":"uninstallModels"}` to delete local models and return the updated model status. A concurrent installation or removal returns HTTP 409. Remote clients receive HTTP 403.
- `POST /api/knowledge/upload?name=guide.pdf` streams a local file as `application/octet-stream` with both models ready. Oversized uploads or text return HTTP 413. Documents without extractable text return HTTP 422.
- `POST /api/knowledge` actions `create` and `word` require `models.installed` to be true and `models.phase` to be `idle`. Otherwise the server returns HTTP 409 (`knowledge_models_required`) without adding the document.

See the [library routes](../../backend/routes/library.ts) and [SDK](../../../../coding-agent/src/docs/library.md).
