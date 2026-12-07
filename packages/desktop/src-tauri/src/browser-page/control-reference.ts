import type { ControlInfo, PageRequest, ResolvedControl } from "./types";
import { pageDocument } from "./page-state";
import {
  visible,
  blocked,
  pointerControl,
  selectorControl,
  isFileInput,
  describe,
} from "./controls";
import { describeForm } from "./forms";
import { sameFileInput } from "./file-input";
import { failure, success, snapshotKey, baselineKey } from "./page-state";

const reject = (message: string) => ({ result: failure(message) });

export const resolveControl = ({
  operation,
  reference,
  expected,
  origin,
}: PageRequest):
  | { result: ReturnType<typeof failure> | ReturnType<typeof success>; control?: never }
  | { control: ResolvedControl; result?: never } => {
  const snapshot = pageDocument()[snapshotKey];
  const entry = reference == null ? undefined : snapshot?.matches.get(reference);
  const el = entry?.el;
  let owner = document;
  for (const frame of entry?.chain ?? []) {
    if (
      frame.ownerDocument !== owner ||
      !frame.isConnected ||
      !visible(frame) ||
      !frame.contentDocument
    )
      return reject("Frame changed. Take a new snapshot.");
    owner = frame.contentDocument;
  }
  if (
    !snapshot ||
    snapshot.href !== location.href ||
    !entry ||
    !el?.isConnected ||
    (el.ownerDocument && el.ownerDocument !== owner) ||
    (!isFileInput(el) && !visible(el)) ||
    blocked(el)
  )
    return reject("Element changed. Take a new snapshot.");
  const interaction = entry.info.interaction;
  const selector = entry.info.selector;
  const matchesSelector = () =>
    !selector || (selectorControl(el) && owner.body.contains(el) && el.matches(selector));
  if (!matchesSelector()) return reject("Control changed. Find it again by CSS selector.");
  if (interaction === "pointer" && !pointerControl(el))
    return reject("Control changed. Find it again by visible text.");
  const readControl = (): ControlInfo => ({
    ...describe(el),
    ...(interaction === "dropzone" && { role: "dropzone" }),
    ...(interaction && { interaction }),
    ...(selector && { selector }),
  });
  const info = readControl();
  if (JSON.stringify(info) !== JSON.stringify(entry.info))
    return reject("Element changed. Take a new snapshot.");
  const form = info.fillable ? describeForm(el, origin) : undefined;
  if (operation === "describe") return { result: success({ ...info, ...(form && { form }) }) };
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
    return reject("Element changed after approval. Take a new snapshot.");
  if (
    selector &&
    !["click", "hover", "scroll"].includes(operation) &&
    !(info.fillable && ["fill", "typeText", "press"].includes(operation))
  )
    return reject(
      "This selector reference supports click and hover. Text input requires an editable target.",
    );
  const consume = () => {
    const prior = pageDocument()[baselineKey]?.matches.find(
      (candidate) => candidate.ref === reference,
    );
    if (prior) prior.consumed = true;
    delete pageDocument()[snapshotKey];
  };
  return {
    control: {
      el,
      owner,
      interaction,
      selector,
      info,
      form,
      matchesSelector,
      readControl,
      consume,
    },
  };
};
