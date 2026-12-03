# Session artifacts

Session artifacts are named copies of generated workspace files. A host that owns a disk-backed session can register deliverables with its public `SessionManager`. Local Web and Desktop chats expose one model tool named `artifact` with two actions:

- `{ "action": "register", "paths": ["out/quiz.mp4", "out/quiz.pdf"] }` saves one batch. The model is instructed to register requested file deliverables before replying, even when the user does not name the tool. Registration requires a successful tool call.
- `{ "action": "delete", "artifact": "quiz.mp4" }` removes a registered copy in the current chat after an explicit user request. Use an exact ID or a unique exact filename.

```typescript
import type { SessionManager } from "@loop-harness/loop";

export const saveDeliverables = (manager: SessionManager) =>
  manager.registerArtifacts(["out/quiz.mp4", "out/quiz.pdf"]);
```

Pass the outputs of one generation together. Loop stores the batch under `artifacts/<batch-id>/` in the session directory and preserves each filename. Same-named files can be registered in separate batches. Registration accepts one to 32 regular workspace files up to 512 MiB each.

The session header in `meta.json` holds the ID, relative path, original name, MIME type, size, creation time and optional favorite time. `favoriteArtifact(id, favorite)` updates metadata without rewriting messages. `artifactFile(id)` resolves a known ID to the local file; calls for an unknown ID return undefined. A new Web draft publishes its metadata on the first normal history commit.

Registration creates a snapshot. Later workspace edits or deletions leave the registered copy intact. `deleteArtifact(id)` removes the saved copy and its metadata. It returns false for unknown IDs. It also clears the record if the saved file is already missing. Workspace originals and attachments already sent to other chats remain available. Archiving preserves the session directory. Deleting the session removes its own artifact copies.

When a saved artifact is sent as an attachment, the model request includes its receiving-session file reference. For PNG, JPEG, WebP, and GIF, Loop also reads the saved copy as visual input when the selected model accepts images and the combined image input fits the per-message limit of four images and 3 MiB. The saved message retains the reference so the same copy is available on later turns. Text-only models and images that exceed the input limits receive the reference with a note. Other artifacts can be read with the [read tool](tools.md#read-attachments-and-archives).

Local Web and Desktop can also upload DOCX and ZIP directly into a chat. `SessionManager.saveUploadedAttachment` streams the original into `attachments/<session-id>/<upload-id>/<filename>`. The message holds a file reference. Uploads leave the list of registered artifacts in `meta.json` untouched.

See the [session format](session-format.md), [storage](../core/artifacts/session-artifacts.ts), and [persistence test](../core/artifacts/session-artifacts.test.ts).
