import type { ControlInfo } from "./types";
export const clean = (text: string | null | false | undefined) =>
  (text || "").replace(/\s+/g, " ").trim().slice(0, 160);
export const visible = (el: Element) => {
  const rect = el.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return false;
  const style = getComputedStyle(el);
  return style.visibility === "visible" && style.opacity !== "0";
};
export const editableHost = (el: Element) =>
  (el as HTMLElement).isContentEditable && !el.parentElement?.isContentEditable;
export const controlSelector =
  'a[href], button, input, textarea, select, [contenteditable], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [onclick], [tabindex]:not([tabindex="-1"])';
export const blocked = (el: Element) =>
  el.matches('input[type="password"], :disabled, [aria-disabled="true"]') ||
  Boolean(el.closest?.('[inert], [aria-disabled="true"]'));
export const isFileInput = (el: Element): el is HTMLInputElement =>
  el.tagName === "INPUT" && (el as HTMLInputElement).type === "file";
export const pointerControl = (el: Element) =>
  getComputedStyle(el).cursor === "pointer" &&
  (!el.parentElement || getComputedStyle(el.parentElement).cursor !== "pointer");
export const selectorControl = (el: Element) =>
  typeof (el as HTMLElement).click === "function" &&
  !isFileInput(el) &&
  !isFileInput(el.closest("label")?.control ?? el) &&
  !el.parentElement?.closest("a[href]");
export const describe = (el: Element): ControlInfo => {
  const control = el as HTMLInputElement;
  const tag = el.tagName.toLowerCase();
  const file = isFileInput(el) && {
    accept: clean(el.accept),
    multiple: el.multiple,
    directory: el.hasAttribute("webkitdirectory"),
  };
  const inputRoles: Partial<Record<string, string>> = {
    checkbox: "checkbox",
    radio: "radio",
    search: "searchbox",
    button: "button",
    submit: "button",
    number: "spinbutton",
  };
  const tagRoles: Partial<Record<string, string>> = {
    a: "link",
    textarea: "textbox",
    select: control.multiple ? "listbox" : "combobox",
    input: inputRoles[control.type] ?? "textbox",
  };
  const role =
    (file && "file") ||
    el.getAttribute("role") ||
    (editableHost(el) && "textbox") ||
    tagRoles[tag] ||
    tag;
  const realm = (el.ownerDocument?.defaultView ?? globalThis) as typeof globalThis;
  const labelledBy = (el.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => el.ownerDocument?.getElementById(id)?.textContent ?? "")
    .join(" ")
    .trim();
  const iconLabel = el.querySelector?.("svg title")?.textContent?.trim();
  const symbol = el.querySelector?.("svg use");
  const iconRef = symbol?.getAttribute("href") || symbol?.getAttribute("xlink:href");
  const hint = clean(
    (iconRef?.startsWith("#") && iconRef) ||
      el.getAttribute("data-testid") ||
      el.getAttribute("id"),
  );
  const expanded = el.getAttribute("aria-expanded");
  const name = clean(
    labelledBy ||
      el.getAttribute("aria-label") ||
      Array.from(control.labels ?? [], (label) => label.innerText).join(" ") ||
      (!(el as HTMLElement).isContentEditable && control.innerText) ||
      el.getAttribute("placeholder") ||
      el.getAttribute("aria-placeholder") ||
      el.getAttribute("data-placeholder") ||
      el.getAttribute("title") ||
      iconLabel,
  );
  const destination = el instanceof realm.HTMLAnchorElement ? el.href : null;
  return {
    role,
    name,
    ...(hint && { hint }),
    ...((expanded === "true" || expanded === "false") && { expanded: expanded === "true" }),
    destination,
    ...(file && { file }),
    fillable:
      (editableHost(el) ||
        el instanceof realm.HTMLTextAreaElement ||
        (el instanceof realm.HTMLInputElement &&
          ["text", "search", "email", "url", "tel", "number"].includes(el.type))) &&
      !control.readOnly &&
      el.getAttribute("aria-readonly") !== "true" &&
      !/password|passcode|secret|one-time-code|cc-/i.test(
        (control.autocomplete ?? "") + " " + (control.name ?? "") + " " + (el.id ?? ""),
      ),
  };
};
