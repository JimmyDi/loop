({
  operation,
  origin,
  address,
  reference,
  point: visualPoint,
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
  caret,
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
  if (operation === "scroll" && !reference) {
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
  // Recover a collapsed caret at the boundary of a non-editable region in the same editor.
  const prepareInsertion = (editor) => {
    if (!editableHost(editor)) return true;
    const selection = editor.ownerDocument.getSelection();
    if (!selection?.rangeCount) return false;
    const elementAt = (node) => (node?.nodeType === 1 ? node : node?.parentElement);
    const anchor = elementAt(selection.anchorNode);
    const focus = elementAt(selection.focusNode);
    if (!anchor || !focus || !editor.contains(anchor) || !editor.contains(focus)) return false;
    const blockedBoundary = (element) => {
      let boundary;
      for (let current = element; current !== editor; current = current.parentElement) {
        if (!current.isContentEditable) boundary = current;
      }
      return boundary;
    };
    const boundary = blockedBoundary(anchor);
    if (!boundary && !blockedBoundary(focus)) return true;
    if (!selection.isCollapsed || !boundary) return false;
    const parent = boundary.parentElement;
    const offset = Array.prototype.indexOf.call(parent.childNodes, boundary);
    if (offset < 0) return false;
    selection.collapse(parent, offset + 1);
    return selection.anchorNode === parent && selection.anchorOffset === offset + 1;
  };
  const positionCaret = (editor) => {
    if (caret == null) return true;
    if (!describe(editor).fillable || !["start", "end"].includes(caret)) return false;
    if (editableHost(editor)) {
      const selection = editor.ownerDocument.getSelection();
      if (!selection) return false;
      const offset = caret === "end" ? editor.childNodes.length : 0;
      selection.collapse(editor, offset);
      return selection.anchorNode === editor && selection.anchorOffset === offset;
    }
    if (typeof editor.selectionStart !== "number") return false;
    const offset = caret === "end" ? editor.value.length : 0;
    editor.setSelectionRange(offset, offset);
    return editor.selectionStart === offset && editor.selectionEnd === offset;
  };
  const controlSelector =
    'a[href], button, input, textarea, select, [contenteditable], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [onclick], [tabindex]:not([tabindex="-1"])';
  const blocked = (el) =>
    el.matches('input[type="password"], :disabled, [aria-disabled="true"]') ||
    Boolean(el.closest?.('[inert], [aria-disabled="true"]'));
  const isFileInput = (el) => el.tagName === "INPUT" && el.type === "file";
  if (operation === "clickAt") {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const { x: relativeX, y: relativeY } = visualPoint ?? {};
    if (!(relativeX >= 0 && relativeX < 1 && relativeY >= 0 && relativeY < 1))
      return failure("Invalid browser screenshot coordinates");
    const x = width * relativeX;
    const y = height * relativeY;
    let hit = document.elementFromPoint(x, y);
    for (let depth = 0; hit?.shadowRoot && depth < 8; depth++) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    if (!hit || blocked(hit) || hit.matches('iframe, frame, input[type="file"]'))
      return failure("The screenshot point does not target an available page control");
    const anchor = hit.closest("a[href]");
    if (anchor && !["http:", "https:"].includes(new URL(anchor.href, location.href).protocol))
      return failure("Unsupported link destination");
    delete document[key];
    delete document[baselineKey];
    return success({ x, y, width, height });
  }
  const sameFileInput = (actual, approved) =>
    Boolean(actual) === Boolean(approved) &&
    actual?.accept === approved?.accept &&
    actual?.multiple === approved?.multiple &&
    actual?.directory === approved?.directory;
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
  const selectorControl = (el) =>
    typeof el.click === "function" &&
    !isFileInput(el) &&
    !isFileInput(el.closest("label")?.control ?? el) &&
    !el.parentElement?.closest("a[href]");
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
    const selector = operation === "find" ? locator?.selector : undefined;
    const collect = (candidates, chain, interaction) => {
      for (const el of candidates) {
        if (matches.length >= 60) break;
        if (selector && !selectorControl(el)) continue;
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
        matches.push({
          el,
          info: { ...info, ...(interaction && { interaction }), ...(selector && { selector }) },
          chain,
        });
      }
    };
    if (selector !== undefined) {
      if (typeof selector !== "string" || !selector.trim() || selector.length > 256 || role || text)
        return failure("Provide a CSS selector on its own");
      let candidates;
      try {
        candidates = document.body.querySelectorAll(selector);
      } catch {
        return failure("Invalid CSS selector");
      }
      collect(candidates, []);
    }
    for (const { doc, chain } of selector ? [] : frames) {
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
        info: { role, name, fillable, hint, expanded, interaction, file, selector },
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
        ...(selector && { selector }),
        ...(expanded !== undefined && { expanded }),
        ...(!selector && fillable && describeForm(el) && { submittable: true }),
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
  const press = (target, edit = false) => {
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
    const keyLocation = code.startsWith("Numpad")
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
        }),
      );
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
  if (operation === "press" && !reference) {
    if (caret != null) return failure("Caret placement requires an editable control reference.");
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
  const selector = entry.info.selector;
  const matchesSelector = () =>
    !selector || (selectorControl(el) && owner.body.contains(el) && el.matches(selector));
  if (!matchesSelector()) return failure("Control changed. Find it again by CSS selector.");
  if (interaction === "pointer" && !pointerControl(el))
    return failure("Control changed. Find it again by visible text.");
  const readControl = () => ({
    ...describe(el),
    ...(interaction === "dropzone" && { role: "dropzone" }),
    ...(interaction && { interaction }),
    ...(selector && { selector }),
  });
  const info = readControl();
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
    !sameFileInput(info.file, expected?.file) ||
    info.interaction !== expected?.interaction ||
    selector !== expected?.selector
  )
    return failure("Element changed after approval. Take a new snapshot.");
  if (
    selector &&
    !["click", "hover", "scroll"].includes(operation) &&
    !(info.fillable && ["fill", "typeText", "press"].includes(operation))
  )
    return failure(
      "This selector reference supports click and hover. Text input requires an editable target.",
    );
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
    const doc = el.ownerDocument;
    const visibleBounds = () => {
      const bounds = el.getBoundingClientRect();
      return {
        left: Math.max(bounds.left, 0),
        top: Math.max(bounds.top, 0),
        right: Math.min(bounds.right, doc.documentElement.clientWidth),
        bottom: Math.min(bounds.bottom, doc.documentElement.clientHeight),
      };
    };
    const outsideViewport = ({ left, top, right, bottom }) => left >= right || top >= bottom;
    const hitAt = (x, y) => {
      const hit = doc.elementFromPoint(x, y);
      if (!hit?.isConnected || blocked(hit)) return;
      if (el.contains(hit)) return hit;
      // A visual label can opt out of hit testing and let its own container receive drops.
      let receiver = el;
      while (receiver && getComputedStyle(receiver).pointerEvents === "none") {
        receiver = receiver.parentElement;
      }
      if (hit === receiver && hit !== doc.body && hit !== doc.documentElement) return hit;
    };
    const findDropPoint = ({ left, top, right, bottom }) => {
      if (outsideViewport({ left, top, right, bottom })) return;
      // Prefer the center of the visible portion, then sample around a partial obstruction.
      for (const y of [0.5, 0.25, 0.75]) {
        for (const x of [0.5, 0.25, 0.75]) {
          const clientX = left + (right - left) * x;
          const clientY = top + (bottom - top) * y;
          if (hitAt(clientX, clientY)) return { clientX, clientY };
        }
      }
    };
    let bounds = visibleBounds();
    if (outsideViewport(bounds)) {
      consume();
      el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      if (
        !el.isConnected ||
        el.ownerDocument !== doc ||
        location.href !== address ||
        realm.location.href !== ownerAddress ||
        !visible(el) ||
        blocked(el) ||
        JSON.stringify({ ...describe(el), role: "dropzone", interaction }) !== JSON.stringify(info)
      )
        return failure("Drop region changed while scrolling. Find it again before dropping files.");
      bounds = visibleBounds();
    }
    const point = findDropPoint(bounds);
    if (!point) {
      return failure(
        outsideViewport(bounds)
          ? "Drop region is still outside the viewport after scrolling. Widen the browser panel or use a file input."
          : "Drop region has no unobstructed hit target in its visible area. Check for overlays before retrying.",
      );
    }
    const dataTransfer = transferFiles(realm);
    const options = {
      bubbles: true,
      cancelable: true,
      composed: true,
      ...point,
      dataTransfer,
    };
    consume();
    for (const type of ["dragenter", "dragover", "drop"]) {
      const hit = hitAt(point.clientX, point.clientY);
      if (
        !el.isConnected ||
        !hit ||
        location.href !== address ||
        realm.location.href !== ownerAddress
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
  if (operation === "scroll") {
    if (deltaY != null) return failure("Provide either a scroll target or a vertical delta");
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    consume();
    return success({ performed: "scroll" });
  }
  if (operation === "hover") {
    if (owner !== document) return failure("Hover requires a target in the top-level page");
    const width = window.innerWidth;
    const height = window.innerHeight;
    const hoverPoint = () => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      const x0 = Math.max(0, left);
      const x1 = Math.min(width, right);
      const y0 = Math.max(0, top);
      const y1 = Math.min(height, bottom);
      if (x0 >= x1 || y0 >= y1) return;
      const x = (x0 + x1) / 2;
      const y = (y0 + y1) / 2;
      const hit = owner.elementFromPoint(x, y);
      if (hit && el.contains(hit)) return { x, y, width, height };
    };
    let point = hoverPoint();
    if (!point) {
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      if (
        location.href !== address ||
        !el.isConnected ||
        el.ownerDocument !== owner ||
        !visible(el) ||
        blocked(el) ||
        !matchesSelector() ||
        (interaction === "pointer" && !pointerControl(el)) ||
        JSON.stringify(readControl()) !== JSON.stringify(info)
      )
        return failure("Control changed while scrolling. Find it again before hovering.");
      point = hoverPoint();
    }
    if (!point)
      return failure("Control is covered or outside the viewport. Find it again before hovering.");
    consume();
    return success(point);
  }
  if (operation === "click") {
    if (info.destination && !["http:", "https:"].includes(new URL(info.destination).protocol))
      return failure("Unsupported link destination");
    if (interaction || selector) {
      const ownerAddress = owner.URL;
      const hitTarget = () => {
        const rect = el.getBoundingClientRect();
        const hit = owner.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return hit && el.contains(hit);
      };
      if (!hitTarget()) {
        el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        if (
          location.href !== address ||
          owner.URL !== ownerAddress ||
          el.ownerDocument !== owner ||
          !el.isConnected ||
          !visible(el) ||
          blocked(el) ||
          !matchesSelector() ||
          (interaction === "pointer" && !pointerControl(el)) ||
          JSON.stringify(readControl()) !== JSON.stringify(info)
        )
          return failure("Control changed while scrolling. Find it again before clicking.");
        if (!hitTarget())
          return failure(
            "Control is covered or outside the viewport. Observe it again before clicking.",
          );
      }
    }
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
        !matchesSelector() ||
        JSON.stringify(readControl()) !== JSON.stringify(info)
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
      !matchesSelector() ||
      JSON.stringify(readControl()) !== JSON.stringify(info)
    )
      return failure("Text control changed while focusing. Take a new snapshot.");
    // Let the WebView edit the control so input listeners see the actual edit.
    if (!positionCaret(el) || !prepareInsertion(el))
      return failure("No editable caret in this control. Find it again before typing.");
    if (!doc.execCommand("insertText", false, value))
      return failure("The browser could not insert text. Take a new snapshot.");
    return success({ performed: "typeText" });
  } else if (operation === "press") {
    el.focus();
    if (
      !el.isConnected ||
      el.ownerDocument.activeElement !== el ||
      !visible(el) ||
      blocked(el) ||
      !matchesSelector()
    )
      return failure("Control could not be focused. Take a new snapshot.");
    if (caret != null && (location.href !== address || !positionCaret(el)))
      return failure("Unable to position the caret in this control. Find it again.");
    consume();
    return press(el, info.fillable);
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
