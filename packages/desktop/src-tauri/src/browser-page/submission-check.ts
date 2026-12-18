import { blocked, visible } from "./controls";

export type SubmissionCheck = {
  account: string;
  target: string;
  content: string;
  checks: Record<"account" | "target" | "editor" | "control" | "receipt", string>;
};

const normalize = (text: string) => text.normalize("NFC").replaceAll("\r\n", "\n").trim();

const matches = (selector: string) => {
  const nodes = document.querySelectorAll<HTMLElement>(selector);
  if (nodes.length > 256) throw new Error("Narrow the submission selector");
  return Array.from(nodes).filter(
    (el) => visible(el) && !el.closest('[hidden], [inert], [aria-hidden="true"]'),
  );
};

const unique = (selector: string) => {
  const nodes = matches(selector);
  return nodes.length === 1 ? nodes[0] : undefined;
};

export const submissionStatus = (check: SubmissionCheck, action?: Element | null) => {
  const { checks, content } = check;
  try {
    const account = unique(checks.account);
    const target = unique(checks.target);
    if (!account || normalize(account.innerText) !== normalize(check.account)) return "account";
    if (!target || target === account || normalize(target.innerText) !== normalize(check.target))
      return "target";
    const editor = unique(checks.editor);
    if (
      !editor ||
      !(
        editor.isContentEditable ||
        editor.matches('textarea, input[type="text"], input:not([type])')
      )
    )
      return "editor";
    const draft = normalize(
      editor.isContentEditable ? editor.innerText : (editor as HTMLInputElement).value,
    );
    const receipts = matches(checks.receipt).filter(
      (el) =>
        !el.contains(editor) &&
        !editor.contains(el) &&
        !el.isContentEditable &&
        normalize(el.innerText) === normalize(content),
    );
    if (receipts.length) return !draft && receipts.length === 1 ? "delivered" : "duplicate";
    if (draft !== normalize(content) || blocked(editor)) return "draft";
    const control = unique(checks.control);
    if (
      !control ||
      blocked(control) ||
      (action !== undefined && (!action || !control.contains(action)))
    )
      return "control";
    return "ready";
  } catch {
    return "selector";
  }
};
