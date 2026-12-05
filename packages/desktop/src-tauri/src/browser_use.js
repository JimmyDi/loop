({
  operation,
  origin,
  address,
  reference,
  value,
  files,
  deltaY,
  locator,
  waitForText,
  since,
  wait,
  key: pressedKey,
  code: physicalCode,
  modifiers,
  holdMs,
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
  const fileSelectionKey = "__loopBrowserFileSelection";
  if (operation === "fileSelection") {
    const selection = document[fileSelectionKey];
    if (selection?.reference !== reference || selection?.address !== address)
      return failure("File selection is no longer available. Check the current page.");
    if (selection.result) delete document[fileSelectionKey];
    return success(selection.result ?? { waitingFor: "file selection" });
  }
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
    el.matches('input[type="password"], :disabled, [aria-disabled="true"]') ||
    Boolean(el.closest?.('[inert], [aria-disabled="true"]'));
  const isFileInput = (el) => el.tagName === "INPUT" && el.type === "file";
  const fileInputs = (root) => {
    const inputs = [];
    const roots = [root];
    for (const scope of roots) {
      for (const input of scope.querySelectorAll('input[type="file"]')) inputs.push(input);
      for (const element of scope.querySelectorAll("*")) {
        if (roots.length >= 32) break;
        if (element.shadowRoot && visible(element)) roots.push(element.shadowRoot);
      }
    }
    return inputs;
  };
  const pointerControl = (el) =>
    getComputedStyle(el).cursor === "pointer" &&
    (!el.parentElement || getComputedStyle(el.parentElement).cursor !== "pointer");
  const findDropLabels = (doc, text) => {
    const matches = new Set();
    if (!text || !doc.createTreeWalker) return matches;
    const walker = doc.createTreeWalker(doc.body, 4);
    for (let count = 0, node; count < 10_000 && (node = walker.nextNode()); count++) {
      const el = node.parentElement;
      if (
        el &&
        !el.closest("script, style, template") &&
        clean(node.textContent).toLowerCase().includes(text) &&
        visible(el)
      )
        matches.add(el);
      if (matches.size >= 60) break;
    }
    return matches;
  };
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
    const file = isFileInput(el) && {
      accept: clean(el.accept),
      multiple: el.multiple,
      directory: el.hasAttribute("webkitdirectory"),
    };
    const role =
      (file && "file") ||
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
      ...(file && { file }),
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
    const role = locator?.role?.toLowerCase();
    const text = locator?.text?.toLowerCase();
    const collect = (candidates, chain, interaction) => {
      for (const el of candidates) {
        if (matches.length >= 60) break;
        if (blocked(el) || (!visible(el) && !(isFileInput(el) && role === "file"))) continue;
        const info =
          interaction === "dropzone" ? { ...describe(el), role: "dropzone" } : describe(el);
        if (role && info.role !== role) continue;
        if (
          text &&
          !info.name.toLowerCase().includes(text) &&
          !info.hint?.toLowerCase().includes(text)
        )
          continue;
        matches.push({ el, info: interaction ? { ...info, interaction } : info, chain });
      }
    };
    for (const { doc, chain } of frames) {
      if (matches.length >= 60) break;
      if (chain.length < 4) {
        for (const frame of doc.querySelectorAll("iframe")) {
          if (frames.length >= 24) break;
          if (visible(frame) && frame.contentDocument?.body && frame.ownerDocument === doc)
            frames.push({ doc: frame.contentDocument, chain: [...chain, frame] });
        }
      }
      if (role === "file") {
        collect(fileInputs(doc), chain);
        continue;
      }
      if (role === "dropzone") {
        collect(findDropLabels(doc, text), chain, "dropzone");
        continue;
      }
      const priority = [];
      const ordinary = [];
      for (const el of doc.querySelectorAll(controlSelector)) {
        if (
          el.closest?.('header, nav, [role="banner"], [role="navigation"], [role="dialog"]') ||
          el.isContentEditable ||
          el.matches('input:not([type="hidden"]), textarea')
        ) {
          priority.push(el);
        } else {
          ordinary.push(el);
        }
      }
      collect(priority, chain);
      collect(ordinary, chain);
    }
    if (!matches.length && text && role !== "file" && role !== "dropzone") {
      for (const { doc, chain } of frames) {
        if (matches.length >= 60) break;
        collect(discoverTextControls(doc, text), chain, "pointer");
      }
    }
    if (operation === "find" && wait === true && !matches.length)
      return success({ waitingFor: "a matching visible control" });
    const baseline = document[baselineKey];
    const previous = baseline?.page.url === location.href ? baseline : undefined;
    const priorEntries = new Map(previous?.matches.map((entry) => [entry.el, entry]));
    const controls = matches.map((entry, index) => {
      const {
        el,
        info: { role, name, fillable, hint, expanded, interaction, file },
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
        ...(file && { file }),
        ...(hint && { hint }),
        ...(interaction && { interaction }),
        ...(expanded !== undefined && { expanded }),
        ...(fillable && describeForm(el) && { submittable: true }),
        ...(chain.length && { frameDepth: chain.length }),
      };
    });
    const observed = document[key];
    const references =
      operation === "find" && observed?.href === location.href ? observed.matches : new Map();
    for (const entry of matches) {
      references.delete(entry.ref);
      references.set(entry.ref, entry);
    }
    // Keep up to two full batches of references across read-only lookups.
    while (references.size > 120) references.delete(references.keys().next().value);
    document[key] = { matches: references, href: location.href };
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
  const press = (target) => {
    const duration = holdMs ?? 0;
    if (!Number.isInteger(duration) || duration < 0 || duration > 2000)
      return failure("Invalid key hold duration");
    if (
      typeof pressedKey !== "string" ||
      !pressedKey ||
      pressedKey.length > 64 ||
      /\p{Cc}/u.test(pressedKey)
    )
      return failure("Invalid browser key");
    const key = pressedKey === "Space" ? " " : pressedKey;
    // Infer physical codes for the US layout. Other layouts can supply an explicit code.
    const punctuation = [
      ["`~", ["Backquote", 192]],
      ["-_", ["Minus", 189]],
      ["=+", ["Equal", 187]],
      ["[{", ["BracketLeft", 219]],
      ["]}", ["BracketRight", 221]],
      ["\\|", ["Backslash", 220]],
      [";:", ["Semicolon", 186]],
      ["'\"", ["Quote", 222]],
      [",<", ["Comma", 188]],
      [".>", ["Period", 190]],
      ["/?", ["Slash", 191]],
    ];
    const namedKeys = new Map([
      ["Backspace", 8],
      ["Tab", 9],
      ["Enter", 13],
      ["Shift", 16],
      ["Control", 17],
      ["Alt", 18],
      ["Pause", 19],
      ["CapsLock", 20],
      ["Escape", 27],
      ["PageUp", 33],
      ["PageDown", 34],
      ["End", 35],
      ["Home", 36],
      ["ArrowLeft", 37],
      ["ArrowUp", 38],
      ["ArrowRight", 39],
      ["ArrowDown", 40],
      ["PrintScreen", 44],
      ["Insert", 45],
      ["Delete", 46],
      ["Meta", 91],
      ["ContextMenu", 93],
      ["NumLock", 144],
      ["ScrollLock", 145],
      ["BrowserBack", 166],
      ["BrowserForward", 167],
      ["BrowserRefresh", 168],
      ["BrowserStop", 169],
      ["BrowserSearch", 170],
      ["BrowserFavorites", 171],
      ["BrowserHome", 172],
      ["AudioVolumeMute", 173],
      ["AudioVolumeDown", 174],
      ["AudioVolumeUp", 175],
      ["MediaTrackNext", 176],
      ["MediaTrackPrevious", 177],
      ["MediaStop", 178],
      ["MediaPlayPause", 179],
    ]);
    const modifierKeys = ["Shift", "Control", "Alt", "Meta"];
    const shiftedDigit = ")!@#$%^&*(".indexOf(key);
    const symbol = key.length === 1 && punctuation.find(([pair]) => pair.includes(key));
    let code = "";
    let keyCode = 0;
    let shifted = false;
    if (/^[a-z]$/i.test(key)) {
      code = "Key" + key.toUpperCase();
      keyCode = code.charCodeAt(3);
      shifted = key === code[3];
    } else if (shiftedDigit >= 0 || /^[0-9]$/.test(key)) {
      shifted = shiftedDigit >= 0;
      const digit = shifted ? shiftedDigit : Number(key);
      code = "Digit" + digit;
      keyCode = 48 + digit;
    } else if (symbol) {
      [code, keyCode] = symbol[1];
      shifted = key === symbol[0][1];
    } else if (/^F(?:[1-9]|1\d|2[0-4])$/.test(key)) {
      code = key;
      keyCode = 111 + Number(key.slice(1));
    } else if (key === " ") {
      code = "Space";
      keyCode = 32;
    } else if (namedKeys.has(key)) {
      code = modifierKeys.includes(key) ? key + "Left" : key;
      keyCode = namedKeys.get(key);
    }
    if (physicalCode != null) {
      if (typeof physicalCode !== "string" || !/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(physicalCode))
        return failure("Invalid physical key code");
      code = physicalCode;
    }
    if (
      modifiers != null &&
      (!Array.isArray(modifiers) ||
        modifiers.length > 4 ||
        modifiers.some((modifier) => !modifierKeys.includes(modifier)))
    )
      return failure("Invalid key modifiers");
    const location = code.startsWith("Numpad")
      ? 3
      : modifierKeys.some((name) => code === name + "Right")
        ? 2
        : modifierKeys.some((name) => code === name + "Left")
          ? 1
          : 0;
    const numpadCodes = new Map([
      ["NumpadMultiply", 106],
      ["NumpadAdd", 107],
      ["NumpadComma", 108],
      ["NumpadSubtract", 109],
      ["NumpadDecimal", 110],
      ["NumpadDivide", 111],
    ]);
    if (/^Numpad[0-9]$/.test(code) && /^[0-9]$/.test(key)) keyCode = 96 + Number(code[6]);
    else if (numpadCodes.has(code)) keyCode = numpadCodes.get(code);
    const realm = target.ownerDocument.defaultView;
    const dispatch = (type, receiver) => {
      const isModifierActive = (name) =>
        key === name
          ? type !== "keyup"
          : (modifiers?.includes(name) ?? (name === "Shift" && shifted));
      const charCode = type === "keypress" ? (key === "Enter" ? 13 : key.codePointAt(0)) : 0;
      return receiver.dispatchEvent(
        new realm.KeyboardEvent(type, {
          key,
          code,
          location,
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
        }),
      );
    };
    const down = dispatch("keydown", target);
    if (down && target.isConnected && (key === "Enter" || [...key].length === 1))
      dispatch("keypress", target);
    const release = () => dispatch("keyup", target.isConnected ? target : target.ownerDocument);
    if (duration) realm.setTimeout(release, duration);
    else release();
    return success({ performed: "press" });
  };
  if (operation === "press" && !reference) {
    const active = document.activeElement;
    const target =
      active &&
      !active.isContentEditable &&
      !active.matches("input, textarea, select, iframe") &&
      !blocked(active)
        ? active
        : document.body;
    delete document[key];
    return press(target);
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
    (!isFileInput(el) && !visible(el)) ||
    blocked(el)
  )
    return failure("Element changed. Take a new snapshot.");
  const interaction = entry.info.interaction;
  if (interaction === "pointer" && !pointerControl(el))
    return failure("Control changed. Find it again by visible text.");
  const info = {
    ...describe(el),
    ...(interaction === "dropzone" && { role: "dropzone" }),
    ...(interaction && { interaction }),
  };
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
    JSON.stringify(info.file) !== JSON.stringify(expected?.file) ||
    info.interaction !== expected?.interaction
  )
    return failure("Element changed after approval. Take a new snapshot.");
  const consume = () => {
    const prior = document[baselineKey]?.matches.find((candidate) => candidate.ref === reference);
    if (prior) prior.consumed = true;
    delete document[key];
  };
  const transferFiles = (realm) => {
    const transfer = new realm.DataTransfer();
    for (const { name, type, data } of files) {
      const binary = atob(data);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
      transfer.items.add(new realm.File([bytes], name, { type }));
    }
    return transfer;
  };
  if (operation === "dropFiles") {
    if (interaction !== "dropzone" || !Array.isArray(files) || files.length < 1 || files.length > 8)
      return failure("Find a visible drop region by its label before dropping files");
    const realm = el.ownerDocument.defaultView;
    const ownerAddress = realm.location.href;
    const bounds = el.getBoundingClientRect();
    const clientX = bounds.left + bounds.width / 2;
    const clientY = bounds.top + bounds.height / 2;
    const hit = el.ownerDocument.elementFromPoint(clientX, clientY);
    if (!hit || !el.contains(hit)) return failure("Drop region is covered or outside the viewport");
    const dataTransfer = transferFiles(realm);
    const options = {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX,
      clientY,
      dataTransfer,
    };
    consume();
    for (const type of ["dragenter", "dragover", "drop"]) {
      if (
        !el.isConnected ||
        !hit.isConnected ||
        location.href !== address ||
        realm.location.href !== ownerAddress ||
        !el.contains(hit)
      )
        return failure("Drop region changed during the operation. Check the page before retrying.");
      hit.dispatchEvent(new realm.DragEvent(type, options));
    }
    return success({ status: "dispatched", names: files.map(({ name }) => name) });
  }
  if (interaction === "dropzone") return failure("Use dropFiles on this drop region");
  if (operation === "setFiles" || operation === "chooseFiles") {
    if (!info.file) return failure("This control is not a file input");
    const realm = el.ownerDocument.defaultView;
    const ownerAddress = realm.location.href;
    const selected = () => ({
      status: "selected",
      names: Array.from(el.files, (file) => file.name),
    });
    if (operation === "chooseFiles") {
      if (document[fileSelectionKey] && !document[fileSelectionKey].result)
        return failure("A file selection is already pending");
      const selection = { reference, address };
      const controller = new realm.AbortController();
      const finish = (result) => {
        selection.result = result;
        controller.abort();
        realm.clearTimeout(timer);
      };
      const timer = realm.setTimeout(() => finish({ status: "timed-out" }), 60_000);
      const options = { capture: true, signal: controller.signal };
      el.addEventListener("input", () => finish(selected()), options);
      el.addEventListener("change", () => finish(selected()), options);
      el.addEventListener("cancel", () => finish({ status: "cancelled" }), options);
      document[fileSelectionKey] = selection;
      consume();
      // Return the request before a native file dialog can block the WebView callback.
      realm.setTimeout(() => {
        if (
          el.isConnected &&
          location.href === address &&
          realm.location.href === ownerAddress &&
          JSON.stringify(describe(el).file) === JSON.stringify(info.file) &&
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
    const transfer = transferFiles(realm);
    el.files = transfer.files;
    const result = selected();
    if (result.names.length !== files.length)
      return failure("The file input did not accept the selection");
    consume();
    el.dispatchEvent(new realm.Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new realm.Event("change", { bubbles: true }));
    return success(result);
  }
  if (info.file) return failure("Use setFiles or chooseFiles on this file input");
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
  } else if (operation === "typeText") {
    if (!info.fillable || typeof value !== "string" || !value || value.length > 2000)
      return failure("This control cannot receive text");
    const doc = el.ownerDocument;
    const ownerAddress = doc.URL;
    consume();
    el.focus();
    if (
      location.href !== address ||
      doc.URL !== ownerAddress ||
      !el.isConnected ||
      doc.activeElement !== el ||
      !visible(el) ||
      blocked(el) ||
      JSON.stringify(describe(el)) !== JSON.stringify(info)
    )
      return failure("Text control changed while focusing. Take a new snapshot.");
    // Let the WebView edit the control so input listeners see the actual edit.
    if (!doc.execCommand("insertText", false, value))
      return failure("The browser could not insert text. Take a new snapshot.");
    return success({ performed: "typeText" });
  } else if (operation === "press") {
    el.focus();
    if (!el.isConnected || el.ownerDocument.activeElement !== el || !visible(el) || blocked(el))
      return failure("Control could not be focused. Take a new snapshot.");
    consume();
    return press(el);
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
