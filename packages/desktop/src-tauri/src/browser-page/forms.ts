import type { PageRequest, ResolvedControl } from "./types";
import { failure, success } from "./page-state";

const parseFormAction = (action: unknown) => {
  if (typeof action !== "string") return null;
  try {
    return new URL(action, location.href);
  } catch {
    return null;
  }
};

export const describeForm = (el: Element, origin: string) => {
  const form = (el as HTMLInputElement).form;
  const address = form ? parseFormAction(form.action) : null;
  if (
    !form ||
    !address ||
    address.origin !== origin ||
    address.username ||
    address.password ||
    form.method !== "get" ||
    (form.target && form.target.toLowerCase() !== "_self")
  )
    return;
  return { address: address.href, method: form.method };
};
export const submitForm = (
  { el, form, consume }: ResolvedControl,
  { expected, origin }: PageRequest,
) => {
  if (!form || form.address !== expected?.form?.address || form.method !== expected.form.method)
    return failure("Form changed. Take a new snapshot.");
  const realm = el.ownerDocument.defaultView as typeof globalThis;
  const target = (el as HTMLInputElement).form;
  consume();
  setTimeout(() => {
    const current = describeForm(el, origin);
    if (
      el.isConnected &&
      (el as HTMLInputElement).form === target &&
      current?.address === form.address
    )
      realm.HTMLFormElement.prototype.requestSubmit.call(target);
  }, 0);
  return success({ requested: "submit" });
};
