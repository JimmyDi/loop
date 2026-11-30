({ operation, origin, address, reference, value, expected }) => {
  const failure = (error) => ({ error });
  const success = (value) => ({ ok: true, value });
  if (location.origin !== origin || location.href !== address || !document.body)
    return failure("Browser page changed");
  const key = "__loopBrowserSnapshot";
  const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility === "visible";
  };
  const describe = (el) => {
    const role = el.getAttribute("role") || el.tagName.toLowerCase();
    const name = clean(
      el.getAttribute("aria-label") ||
        Array.from(el.labels ?? [], (label) => label.innerText).join(" ") ||
        el.innerText ||
        el.getAttribute("placeholder") ||
        el.getAttribute("title"),
    );
    const destination = el instanceof HTMLAnchorElement ? el.href : null;
    return {
      role,
      name,
      destination,
      fillable:
        (el instanceof HTMLTextAreaElement ||
          (el instanceof HTMLInputElement &&
            ["text", "search", "email", "url", "tel", "number"].includes(el.type))) &&
        !el.readOnly &&
        !/password|passcode|secret|one-time-code|cc-/i.test(
          (el.autocomplete ?? "") + " " + (el.name ?? "") + " " + (el.id ?? ""),
        ),
    };
  };
  if (operation === "snapshot") {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const elements = Array.from(
      document.querySelectorAll(
        'a[href], button, input, textarea, select, [role="button"], [role="link"]',
      ),
    )
      .filter(
        (el) =>
          visible(el) &&
          !el.matches(
            'input[type="password"], input[type="file"], :disabled, [aria-disabled="true"]',
          ),
      )
      .slice(0, 60);
    const details = elements.map(describe);
    document[key] = { token, elements, details, href: location.href };
    return success({
      title: clean(document.title),
      text: document.body.innerText.slice(0, 6000),
      controls: details.map(({ role, name, fillable }, index) => ({
        ref: token + ":" + index,
        role,
        name,
        fillable,
      })),
    });
  }
  const snapshot = document[key];
  const match = /^([a-f0-9]{36}):(\d{1,2})$/i.exec(reference ?? "");
  const [, token, index] = match ?? [];
  const el = snapshot?.elements[Number(index)];
  if (
    !snapshot ||
    snapshot.token !== token ||
    snapshot.href !== location.href ||
    !el?.isConnected ||
    !visible(el) ||
    el.matches(':disabled, [aria-disabled="true"], input[type="password"], input[type="file"]')
  )
    return failure("Element changed. Take a new snapshot.");
  const info = describe(el);
  if (JSON.stringify(info) !== JSON.stringify(snapshot.details[Number(index)]))
    return failure("Element changed. Take a new snapshot.");
  if (operation === "describe") return success(info);
  if (
    info.role !== expected?.role ||
    info.name !== expected?.name ||
    info.destination !== expected?.destination ||
    info.fillable !== expected?.fillable
  )
    return failure("Element changed after approval. Take a new snapshot.");
  if (operation === "click") {
    if (info.destination && !["http:", "https:"].includes(new URL(info.destination).protocol))
      return failure("Unsupported link destination");
    el.click();
  } else if (operation === "fill") {
    if (!info.fillable || typeof value !== "string" || value.length > 2000)
      return failure("This control cannot be filled");
    const prototype =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    return failure("Unsupported browser operation");
  }
  delete document[key];
  return success({ performed: operation });
};
