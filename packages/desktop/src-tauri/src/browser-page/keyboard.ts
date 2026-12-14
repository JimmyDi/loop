import type { PageRequest, ResolvedControl } from "./types";
import { pageDocument } from "./page-state";
import { keyboardLayout } from "./keyboard-layout";
import { visible, blocked, describe } from "./controls";
import { prepareInsertion, positionCaret } from "./editor";
import { failure, success, snapshotKey } from "./page-state";

const pressKey = (request: PageRequest, target: Element, edit = false) => {
  const { address, modifiers, holdMs } = request;
  const duration = holdMs ?? 0;
  if (!Number.isInteger(duration) || duration < 0 || duration > 2000)
    return failure("Invalid key hold duration");
  const { key, code, keyCode, keyLocation, shifted, error } = keyboardLayout(request);
  if (error !== undefined) return failure(error);
  const realm = target.ownerDocument.defaultView as typeof globalThis;
  const dispatch = (type: "keydown" | "keypress" | "keyup", receiver: Element | Document) => {
    const isModifierActive = (name: string) =>
      key === name
        ? type !== "keyup"
        : (modifiers?.includes(name) ?? (name === "Shift" && shifted));
    const charCode = type === "keypress" ? (key === "Enter" ? 13 : key.codePointAt(0)!) : 0;
    const options = {
      key,
      code,
      location: keyLocation,
      keyCode,
      charCode,
      which: charCode || keyCode,
      bubbles: true,
      cancelable: true,
      composed: true,
      shiftKey: isModifierActive("Shift"),
      ctrlKey: isModifierActive("Control"),
      altKey: isModifierActive("Alt"),
      metaKey: isModifierActive("Meta"),
    };
    return receiver.dispatchEvent(new realm.KeyboardEvent(type, options));
  };
  const printable = [...key].length === 1;
  const owner = target.ownerDocument;
  const ownerAddress = owner.URL;
  const stillFocused = () =>
    location.href === address &&
    owner.URL === ownerAddress &&
    target.ownerDocument === owner &&
    target.isConnected &&
    owner.activeElement === target &&
    visible(target) &&
    !blocked(target) &&
    describe(target).fillable;
  const canEdit = edit && !modifiers?.some((value) => value !== "Shift");
  const wantsEdit = canEdit && (printable || key === "Backspace");
  if (wantsEdit && printable && (!stillFocused() || !prepareInsertion(target)))
    return failure("No editable caret in this control. Find it again before typing.");
  const down = dispatch("keydown", target);
  const accepted = !down
    ? false
    : target.isConnected && (key === "Enter" || printable)
      ? dispatch("keypress", target)
      : true;
  const changedFocus = wantsEdit && accepted && !stillFocused();
  let editStatus;
  if (wantsEdit && !changedFocus) {
    if (!accepted) editStatus = "cancelled_by_page";
    else {
      const applied = printable
        ? owner.execCommand("insertText", false, key)
        : owner.execCommand("delete");
      if (!applied) editStatus = "not_applied";
    }
  }
  const release = () => dispatch("keyup", target.isConnected ? target : owner);
  if (duration) realm.setTimeout(release, duration);
  else release();
  if (changedFocus) return failure("Editor changed during the key press. Find it again.");
  return success({ performed: "press", ...(editStatus && { editStatus }) });
};

export const pressPage = (request: PageRequest) => {
  const { caret } = request;
  if (caret != null) return failure("Caret placement requires an editable control reference.");
  const active = document.activeElement;
  const target =
    active &&
    !(active as HTMLElement).isContentEditable &&
    !active.matches("input, textarea, select, iframe") &&
    !blocked(active)
      ? active
      : document.body;
  delete pageDocument()[snapshotKey];
  return pressKey(request, target);
};

export const pressControl = (
  request: PageRequest,
  { el, matchesSelector, consume, info }: ResolvedControl,
) => {
  const { address, caret } = request;
  (el as HTMLElement).focus();
  if (
    !el.isConnected ||
    el.ownerDocument.activeElement !== el ||
    !visible(el) ||
    blocked(el) ||
    !matchesSelector()
  )
    return failure("Control could not be focused. Take a new snapshot.");
  if (caret != null && (location.href !== address || !positionCaret(el, caret)))
    return failure("Unable to position the caret in this control. Find it again.");
  consume();
  return pressKey(request, el, info.fillable);
};
