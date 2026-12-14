import type {
  FileInput,
  FileSelection,
  FileSelectionResult,
  PageRequest,
  ResolvedControl,
  UploadedFile,
} from "./types";
import { pageDocument } from "./page-state";
import { describe, blocked } from "./controls";
import { failure, success, fileSelectionKey } from "./page-state";

export const sameFileInput = (actual?: FileInput, approved?: FileInput) =>
  Boolean(actual) === Boolean(approved) &&
  actual?.accept === approved?.accept &&
  actual?.multiple === approved?.multiple &&
  actual?.directory === approved?.directory;
export const transferFiles = (realm: typeof globalThis, files: UploadedFile[]) => {
  const transfer = new realm.DataTransfer();
  for (const { name, type, data } of files) {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    transfer.items.add(new realm.File([bytes], name, { type }));
  }
  return transfer;
};

export const readFileSelection = ({ address, reference }: PageRequest) => {
  const selection = pageDocument()[fileSelectionKey];
  if (!selection || selection.reference !== reference || selection.address !== address)
    return failure("File selection is no longer available. Check the current page.");
  if (selection.result) delete pageDocument()[fileSelectionKey];
  return success(selection.result ?? { waitingFor: "file selection" });
};

export const selectFiles = (
  { operation, address, reference, files }: PageRequest,
  { el: element, info, consume }: ResolvedControl,
) => {
  const el = element as HTMLInputElement;
  if (!info.file) return failure("This control is not a file input");
  const realm = el.ownerDocument.defaultView as typeof globalThis;
  const ownerAddress = realm.location.href;
  const selected = (): FileSelectionResult & { names: string[] } => ({
    status: "selected",
    names: Array.from(el.files!, (file) => file.name),
  });
  if (operation === "chooseFiles") {
    const pending = pageDocument()[fileSelectionKey];
    if (pending && !pending.result) return failure("A file selection is already pending");
    const selection: FileSelection = { reference, address };
    const controller = new realm.AbortController();
    const finish = (result: FileSelectionResult) => {
      selection.result = result;
      controller.abort();
      realm.clearTimeout(timer);
    };
    const timer = realm.setTimeout(() => finish({ status: "timed-out" }), 60_000);
    const options = { capture: true, signal: controller.signal };
    el.addEventListener("input", () => finish(selected()), options);
    el.addEventListener("change", () => finish(selected()), options);
    el.addEventListener("cancel", () => finish({ status: "cancelled" }), options);
    pageDocument()[fileSelectionKey] = selection;
    consume();
    // Return the request before a native file dialog can block the WebView callback.
    realm.setTimeout(() => {
      if (
        el.isConnected &&
        location.href === address &&
        realm.location.href === ownerAddress &&
        sameFileInput(describe(el).file, info.file) &&
        !blocked(el)
      )
        el.click();
      else finish({ status: "unavailable" });
    }, 0);
    return success({ status: "waiting" });
  }
  if (
    !Array.isArray(files) ||
    files.length < 1 ||
    files.length > 8 ||
    info.file.directory ||
    (!info.file.multiple && files.length > 1)
  )
    return failure("Invalid file selection");
  const transfer = transferFiles(realm, files);
  el.files = transfer.files;
  const result = selected();
  if (result.names.length !== files.length)
    return failure("The file input did not accept the selection");
  consume();
  el.dispatchEvent(new realm.Event("input", { bubbles: true, composed: true }));
  el.dispatchEvent(new realm.Event("change", { bubbles: true }));
  return success(result);
};
