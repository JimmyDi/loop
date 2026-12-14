import type { PageRequest, ControlReference } from "./types";
import { pageDocument } from "./page-state";
import { clean } from "./controls";
import { describeForm } from "./forms";
import { discoverControls } from "./control-discovery";
import { success, failure, snapshotKey, baselineKey } from "./page-state";

export const observeControls = ({
  operation,
  origin,
  locator,
  waitForText,
  wait,
  since,
}: PageRequest) => {
  const pageText = operation === "snapshot" ? document.body.innerText : undefined;
  if (
    pageText !== undefined &&
    waitForText &&
    !pageText.toLowerCase().includes(waitForText.toLowerCase())
  )
    return success({
      waitingFor: "the requested visible text",
      page: { title: clean(document.title), url: location.href, text: pageText.slice(0, 1000) },
    });
  const token = Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const { matches, error } = discoverControls({ operation, locator });
  if (error !== undefined) return failure(error);
  if (operation === "find" && wait === true && !matches.length)
    return success({ waitingFor: "a matching visible control" });
  const baseline = pageDocument()[baselineKey];
  const previous = baseline?.page.url === location.href ? baseline : undefined;
  const priorEntries = new Map(previous?.matches.map((entry) => [entry.el, entry]));
  const entries = matches.map((entry, index) => {
    const { el, chain } = entry;
    const prior = priorEntries.get(el);
    const sameControl =
      prior &&
      JSON.stringify(prior.info) === JSON.stringify(entry.info) &&
      prior.chain.length === chain.length &&
      prior.chain.every((frame, i) => frame === chain[i]);
    return { ...entry, ref: sameControl && !prior.consumed ? prior.ref : token + ":" + index };
  });
  const controls = entries.map(
    ({
      ref,
      el,
      info: { role, name, fillable, hint, expanded, interaction, file, selector },
      chain,
    }) => {
      return {
        ref,
        role,
        name,
        fillable,
        ...(file && { file }),
        ...(hint && { hint }),
        ...(interaction && { interaction }),
        ...(selector && { selector }),
        ...(expanded !== undefined && { expanded }),
        ...(!selector && fillable && describeForm(el, origin) && { submittable: true }),
        ...(chain.length && { frameDepth: chain.length }),
      };
    },
  );
  const observed = pageDocument()[snapshotKey];
  const references =
    operation === "find" && observed?.href === location.href
      ? observed.matches
      : new Map<string, ControlReference>();
  for (const entry of entries) {
    references.delete(entry.ref);
    references.set(entry.ref, entry);
  }
  // Keep up to two full batches of references across read-only lookups.
  while (references.size > 120) references.delete(references.keys().next().value!);
  pageDocument()[snapshotKey] = { matches: references, href: location.href };
  if (operation === "find") return success({ controls });
  const page = {
    title: clean(document.title),
    url: location.href,
    text: pageText!.slice(0, 6000),
    controls,
  };
  pageDocument()[baselineKey] = { id: token, page, matches: entries };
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
};
