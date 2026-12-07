# Artifacts

Use the back arrow next to the Artifacts title to return to the current chat.

Open **Artifacts** below **Automation** in the local sidebar. The page lists registered deliverables grouped by their source chat, including archived chats. Select a chat row to open the conversation. Search file or chat names or choose a file type from the menu. **My favorites** is off by default. Toggle it on to show only favorites. The menu marks the selected type with a checkmark.

Ask for files as deliverables in chat. Loop tells the model to register the requested outputs automatically. If a file was created but is missing from Artifacts, ask in the same chat to add the existing file. Ordinary repository edits and intermediate files are excluded unless requested.

Select a file name to open a preview tab in the workspace side panel. Switch or close tabs in the toolbar, toggle the panel to hide it while keeping its tabs, or resize it by dragging the divider on desktop. Preview supports images, audio, video, PDFs, and UTF-8 text. Videos fit the available panel width and height below the download bar, and the preview can scroll when space is limited. Other formats can be downloaded. Hover or focus a row to reveal its checkbox and actions. **Open folder** opens the host's file manager at the artifact's batch directory.

In the wide layout, drag the right edge of a column heading to resize it. You can also focus the edge and use the Left and Right arrow keys. Widths are remembered locally. Narrow layouts use compact columns. The **⋯** menu opens to the right of the row button when space permits, then tries the left side and falls back below. Use the arrow keys to navigate, Enter to choose an action, or Escape to close the menu and return focus to the row button.

Choose **Delete artifact** in the row menu and confirm to remove the saved copy. Loop removes the item from the list, closes its preview, and hides the source chat group when it has no artifacts left. You can also ask to delete a registered artifact in its source chat. The model uses the same `artifact` tool for registration and deletion. Deletion accepts an exact ID or filename. If multiple versions share a name, choose the intended row in Artifacts.

Use the action beside a filename to add one item, or select two or more items to use the bulk action. Loop opens a new chat with **No project** and removable attachment cards. Sending a message copies the files into the receiving chat under `attachments/<source-session-id>/<artifact-id>/`, so deleting the source chat does not invalidate already sent attachments. The model receives local file references. PNG, JPEG, WebP, and GIF attachments also enter the model request as images when the selected model supports vision and the message stays within the combined image limit of four images and 3 MiB. For text-only models, the composer shows a notice and the image stays attached as a file reference. Access through tools follows the chat's normal permissions. The [read tool](../../../../coding-agent/src/docs/tools.md#read-attachments-and-archives) reads text, DOCX body content, and selected ZIP entries.

See [session artifacts](../../../../coding-agent/src/docs/artifacts.md) for storage details.
