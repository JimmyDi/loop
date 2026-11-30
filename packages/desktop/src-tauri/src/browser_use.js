({
  operation,
  origin,
  address,
  reference,
  value,
  deltaY,
  locator,
  waitForText,
  since,
  wait,
  key: pressedKey,
  expected,
}) => {
  const failure = (error) => ({ error });
  const success = (value) => ({ ok: true, value });
  if (location.origin !== origin) return failure("Browser page changed");
  const observe = operation === "snapshot" || operation === "find";
  if (location.href !== address) {
    return observe
      ? success({ waitingFor: "same-site navigation" })
      : failure("Browser page changed");
  }
  if (observe && (!document.body || document.readyState === "loading"))
    return success({ waitingFor: "the document to become readable" });
  if (!document.body) return failure("Browser page is not ready");
  const key = "__loopBrowserSnapshot";
  const baselineKey = "__loopBrowserBaseline";
  if (operation === "back" || operation === "forward") {
    delete document[key];
    delete document[baselineKey];
    // Let the host receive the result before the page starts navigating.
    setTimeout(() => history[operation](), 0);
    return success({ requested: operation });
  }
  if (operation === "scroll") {
    if (!Number.isInteger(deltaY) || Math.abs(deltaY) > 4000)
      return failure("Invalid scroll distance");
    const before = window.scrollY;
    delete document[key];
    window.scrollBy({ top: deltaY, behavior: "instant" });
    return success({ performed: "scroll", scrolledY: window.scrollY - before });
  }
  const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility === "visible";
  };
  const editableHost = (el) => el.isContentEditable && !el.parentElement?.isContentEditable;
  const controlSelector =
    'a[href], button, input, textarea, select, [contenteditable], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [onclick], [tabindex]:not([tabindex="-1"])';
  const blocked = (el) =>
    el.matches('input[type="password"], input[type="file"], :disabled, [aria-disabled="true"]') ||
    Boolean(el.closest?.('[inert], [aria-disabled="true"]'));
  const pointerControl = (el) =>
    getComputedStyle(el).cursor === "pointer" &&
    (!el.parentElement || getComputedStyle(el.parentElement).cursor !== "pointer");
  const discoverTextControls = (doc, text) => {
    const controls = new Set();
    if (!text || !doc.createTreeWalker) return controls;
    const walker = doc.createTreeWalker(doc.body, 4);
    const query = text.toLowerCase();
    for (let count = 0, node; count < 10_000 && (node = walker.nextNode()); count++) {
      const label = clean(node.textContent).toLowerCase();
      if (!label || !label.includes(query)) continue;
      const leaf = node.parentElement;
      if (
        !leaf ||
        !visible(leaf) ||
        leaf.closest(controlSelector + ", script, style, [hidden], [inert]")
      )
        continue;
      for (let el = leaf; el && el !== doc.body; el = el.parentElement) {
        if (pointerControl(el)) {
          if (clean(el.innerText).toLowerCase() === label && visible(el)) controls.add(el);
          break;
        }
      }
      if (controls.size >= 60) break;
    }
    return controls;
  };
  const describeForm = (el) => {
    const form = el.form;
    const address = form && URL.parse(form.action);
    if (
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
  const describe = (el) => {
    const tag = el.tagName.toLowerCase();
    const role =
      el.getAttribute("role") ||
      (editableHost(el) && "textbox") ||
      {
        a: "link",
        textarea: "textbox",
        select: el.multiple ? "listbox" : "combobox",
        input:
          {
            checkbox: "checkbox",
            radio: "radio",
            search: "searchbox",
            button: "button",
            submit: "button",
            number: "spinbutton",
          }[el.type] ?? "textbox",
      }[tag] ||
      tag;
    const realm = el.ownerDocument?.defaultView ?? globalThis;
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
        Array.from(el.labels ?? [], (label) => label.innerText).join(" ") ||
        (!el.isContentEditable && el.innerText) ||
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
      fillable:
        (editableHost(el) ||
          el instanceof realm.HTMLTextAreaElement ||
          (el instanceof realm.HTMLInputElement &&
            ["text", "search", "email", "url", "tel", "number"].includes(el.type))) &&
        !el.readOnly &&
        el.getAttribute("aria-readonly") !== "true" &&
        !/password|passcode|secret|one-time-code|cc-/i.test(
          (el.autocomplete ?? "") + " " + (el.name ?? "") + " " + (el.id ?? ""),
        ),
    };
  };
  if (observe) {
    const pageText = operation === "snapshot" ? document.body.innerText : undefined;
    if (waitForText && !pageText.toLowerCase().includes(waitForText.toLowerCase()))
      return success({ waitingFor: "the requested visible text" });
    const token = Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const frames = [{ doc: document, chain: [] }];
    const matches = [];
    for (const { doc, chain } of frames) {
      if (matches.length >= 60) break;
      if (chain.length < 4) {
        for (const frame of doc.querySelectorAll("iframe")) {
          if (frames.length >= 24) break;
          if (visible(frame) && frame.contentDocument?.body && frame.ownerDocument === doc)
            frames.push({ doc: frame.contentDocument, chain: [...chain, frame] });
        }
      }
      const inferred = discoverTextControls(doc, locator?.text);
      const candidates = [...doc.querySelectorAll(controlSelector), ...inferred];
      const priority = (el) =>
        Number(
          Boolean(
            el.closest?.('header, nav, [role="banner"], [role="navigation"], [role="dialog"]') ||
              el.isContentEditable ||
              el.matches('input:not([type="hidden"]), textarea'),
          ),
        );
      const ranked = candidates.map((el) => ({ el, priority: priority(el) }));
      ranked.sort((left, right) => right.priority - left.priority);
      for (const { el } of ranked) {
        if (matches.length >= 60) break;
        if (!visible(el) || blocked(el)) continue;
        const info = { ...describe(el), ...(inferred.has(el) && { interaction: "pointer" }) };
        if (locator?.role && info.role !== locator.role.toLowerCase()) continue;
        if (
          locator?.text &&
          ![info.name, info.hint ?? ""].some((text) =>
            text.toLowerCase().includes(locator.text.toLowerCase()),
          )
        )
          continue;
        matches.push({ el, info, chain });
      }
    }
    if (operation === "find" && wait && !matches.length)
      return success({ waitingFor: "a matching visible control" });
    const baseline = document[baselineKey];
    const previous = baseline?.page.url === location.href ? baseline : undefined;
    const priorEntries = new Map(previous?.matches.map((entry) => [entry.el, entry]));
    const controls = matches.map((entry, index) => {
      const {
        el,
        info: { role, name, fillable, hint, expanded, interaction },
        chain,
      } = entry;
      const prior = priorEntries.get(el);
      const sameControl =
        prior &&
        JSON.stringify(prior.info) === JSON.stringify(entry.info) &&
        prior.chain.length === chain.length &&
        prior.chain.every((frame, i) => frame === chain[i]);
      entry.ref = sameControl && !prior.consumed ? prior.ref : token + ":" + index;
      return {
        ref: entry.ref,
        role,
        name,
        fillable,
        ...(hint && { hint }),
        ...(interaction && { interaction }),
        ...(expanded !== undefined && { expanded }),
        ...(fillable && describeForm(el) && { submittable: true }),
        ...(chain.length && { frameDepth: chain.length }),
      };
    });
    document[key] = {
      matches: new Map(matches.map((entry) => [entry.ref, entry])),
      href: location.href,
    };
    if (operation === "find") return success({ controls });
    const page = {
      title: clean(document.title),
      url: location.href,
      text: pageText.slice(0, 6000),
      controls,
    };
    document[baselineKey] = { id: token, page, matches };
    if (!since || previous?.id !== since) return success({ snapshotId: token, ...page });
    const old = new Map(previous.page.controls.map((control) => [control.ref, control]));
    const currentRefs = new Set(controls.map((control) => control.ref));
    const changedControls = controls.filter(
      (control) => JSON.stringify(old.get(control.ref)) !== JSON.stringify(control),
    );
    const removedRefs = [...old.keys()].filter((ref) => !currentRefs.has(ref));
    const changes = {
      ...(page.title !== previous.page.title && { title: page.title }),
      ...(page.text !== previous.page.text && { text: page.text }),
      ...(changedControls.length && { controls: changedControls }),
      ...(removedRefs.length && { removedRefs }),
    };
    return success({
      snapshotId: token,
      baseSnapshotId: since,
      ...(Object.keys(changes).length ? changes : { unchanged: true }),
    });
  }
  const snapshot = document[key];
  const entry = snapshot?.matches.get(reference);
  const el = entry?.el;
  let owner = document;
  for (const frame of entry?.chain ?? []) {
    if (
      frame.ownerDocument !== owner ||
      !frame.isConnected ||
      !visible(frame) ||
      !frame.contentDocument
    )
      return failure("Frame changed. Take a new snapshot.");
    owner = frame.contentDocument;
  }
  if (
    !snapshot ||
    snapshot.href !== location.href ||
    !el?.isConnected ||
    (el.ownerDocument && el.ownerDocument !== owner) ||
    !visible(el) ||
    blocked(el)
  )
    return failure("Element changed. Take a new snapshot.");
  const interaction = entry.info.interaction;
  if (interaction && !pointerControl(el))
    return failure("Control changed. Find it again by visible text.");
  const info = { ...describe(el), ...(interaction && { interaction }) };
  if (JSON.stringify(info) !== JSON.stringify(entry.info))
    return failure("Element changed. Take a new snapshot.");
  const form = info.fillable ? describeForm(el) : undefined;
  if (operation === "describe") return success({ ...info, ...(form && { form }) });
  if (
    info.role !== expected?.role ||
    info.name !== expected?.name ||
    info.hint !== expected?.hint ||
    info.expanded !== expected?.expanded ||
    info.destination !== expected?.destination ||
    info.fillable !== expected?.fillable ||
    info.interaction !== expected?.interaction
  )
    return failure("Element changed after approval. Take a new snapshot.");
  const consume = () => {
    const prior = document[baselineKey]?.matches.find((candidate) => candidate.ref === reference);
    if (prior) prior.consumed = true;
    delete document[key];
  };
  if (operation === "click") {
    if (interaction) {
      const rect = el.getBoundingClientRect();
      const hit = el.ownerDocument.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      if (!hit || !el.contains(hit))
        return failure(
          "Control is covered or outside the viewport. Observe it again before clicking.",
        );
    }
    if (info.destination && !["http:", "https:"].includes(new URL(info.destination).protocol))
      return failure("Unsupported link destination");
    el.click();
  } else if (operation === "fill") {
    if (!info.fillable || typeof value !== "string" || value.length > 2000)
      return failure("This control cannot be filled");
    if (editableHost(el)) {
      const doc = el.ownerDocument;
      el.focus();
      if (
        !el.isConnected ||
        doc.activeElement !== el ||
        !editableHost(el) ||
        !visible(el) ||
        JSON.stringify(describe(el)) !== JSON.stringify(info)
      )
        return failure("Editor changed while focusing. Take a new snapshot.");
      const selection = doc.getSelection();
      if (!selection) return failure("Unable to select text in this editor");
      selection.selectAllChildren(el);
      consume();
      // Use the WebView editing path so the editor receives its native input event and undo entry.
      if (
        !doc.execCommand(value ? "insertText" : "delete", false, value) &&
        (value || el.textContent)
      )
        return failure("The editor did not accept the text. Take a new snapshot.");
      return success({ performed: "fill" });
    }
    const realm = el.ownerDocument?.defaultView ?? globalThis;
    const prototype =
      el instanceof realm.HTMLTextAreaElement
        ? realm.HTMLTextAreaElement.prototype
        : realm.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(el, value);
    el.dispatchEvent(new realm.Event("input", { bubbles: true }));
    el.dispatchEvent(new realm.Event("change", { bubbles: true }));
  } else if (operation === "press") {
    if (
      !["Enter", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(
        pressedKey,
      )
    )
      return failure("Unsupported browser key");
    const realm = el.ownerDocument.defaultView;
    const key = pressedKey === "Space" ? " " : pressedKey;
    const code = pressedKey;
    el.focus();
    if (!el.isConnected || el.ownerDocument.activeElement !== el || !visible(el))
      return failure("Control could not be focused. Take a new snapshot.");
    const keyCode = {
      Enter: 13,
      Escape: 27,
      ArrowUp: 38,
      ArrowDown: 40,
      ArrowLeft: 37,
      ArrowRight: 39,
      Space: 32,
    }[pressedKey];
    const dispatch = (type) => {
      if (!el.isConnected || el.ownerDocument.activeElement !== el) return false;
      return el.dispatchEvent(
        new realm.KeyboardEvent(type, {
          key,
          code,
          keyCode,
          which: keyCode,
          bubbles: true,
          cancelable: true,
          composed: true,
        }),
      );
    };
    if (dispatch("keydown") && (key === "Enter" || key === " ")) dispatch("keypress");
    dispatch("keyup");
  } else if (operation === "submit") {
    if (!form || form.address !== expected?.form?.address || form.method !== expected.form.method)
      return failure("Form changed. Take a new snapshot.");
    const realm = el.ownerDocument.defaultView;
    const target = el.form;
    consume();
    setTimeout(() => {
      const current = describeForm(el);
      if (el.isConnected && el.form === target && current?.address === form.address)
        realm.HTMLFormElement.prototype.requestSubmit.call(target);
    }, 0);
    return success({ requested: "submit" });
  } else {
    return failure("Unsupported browser operation");
  }
  consume();
  return success({ performed: operation });
};
