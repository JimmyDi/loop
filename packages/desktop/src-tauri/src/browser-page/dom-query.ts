import { submissionStatus, type SubmissionCheck } from "./submission-check";
import { pageBarrier } from "./interaction-review";

type Query = {
  selector?: string;
  scope?: string;
  limit?: number;
  text?: boolean;
  rect?: boolean;
  styles?: string[];
  fields?: string[];
  since?: string;
};

type QueryBaseline = {
  queryId: string;
  root: Element | null;
  nodes: Element[];
  serialized: string[];
};

const queryPage = ({
  origin,
  address,
  query,
  expected,
}: {
  origin: string;
  address: string;
  query?: Query | null;
  expected?: { submissionCheck?: SubmissionCheck; address?: string } | null;
}) => {
  if (location.origin !== origin) return { error: "Browser page changed" };
  if (location.href !== address) return { ok: true, value: { waitingFor: "same-site navigation" } };
  if (!document.body || document.readyState === "loading") {
    return { ok: true, value: { waitingFor: "the document to become readable" } };
  }

  const barrier = pageBarrier();
  if (barrier) return { error: barrier };
  if (expected?.submissionCheck) {
    if (expected.address !== location.href) return { error: "Browser page changed" };
    return { ok: true, value: { submissionStatus: submissionStatus(expected.submissionCheck) } };
  }
  const { selector, scope, limit = 32, text, rect, styles = [], fields, since } = query ?? {};
  const validSelector = (value: unknown): value is string =>
    typeof value === "string" && value.trim().length > 0 && value.length <= 512;
  if (!validSelector(selector) || (scope !== undefined && !validSelector(scope))) {
    return { error: "Invalid DOM query selector" };
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 256)
    return { error: "Invalid DOM query limit" };
  const supportedFields = ["tag", "id", "classes", "text", "rect"];
  if (
    fields !== undefined &&
    (!Array.isArray(fields) ||
      fields.length > 5 ||
      fields.some((name) => !supportedFields.includes(name)))
  ) {
    return { error: "Unsupported DOM query field" };
  }
  const projection = new Set(
    fields ?? [
      "tag",
      "id",
      "classes",
      ...(text === true ? ["text"] : []),
      ...(rect === true ? ["rect"] : []),
    ],
  );
  const supportedStyles = new Set([
    "background-color",
    "background-position",
    "color",
    "opacity",
    "transform",
  ]);
  if (
    !Array.isArray(styles) ||
    styles.length > 5 ||
    styles.some((name) => !supportedStyles.has(name))
  ) {
    return { error: "Unsupported DOM query style" };
  }

  let root;
  let candidates;
  try {
    root = scope === undefined ? document.body : document.body.querySelector(scope);
    candidates = root?.querySelectorAll(selector) ?? [];
  } catch (error) {
    if ((error as { name?: string } | null)?.name !== "SyntaxError") throw error;
    return { error: "Invalid DOM query selector" };
  }

  const elements = [];
  const nodes: Element[] = [];
  const serialized = [];
  let truncated = false;
  let remaining = 32_000;
  const properties = [...new Set(styles)].sort();
  for (let index = 0; index < candidates.length; index++) {
    if (index >= 4096) {
      truncated = true;
      break;
    }
    const element = candidates[index];
    if (element.closest('script, style, template, input[type="password"], input[type="file"]'))
      continue;
    const bounds = element.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) continue;
    const computed = getComputedStyle(element);
    if (computed.visibility !== "visible") continue;
    if (elements.length >= limit) {
      truncated = true;
      break;
    }
    const entry = {
      ...(projection.has("tag") && { tag: element.localName.slice(0, 64) }),
      ...(projection.has("id") && element.id && { id: element.id.slice(0, 160) }),
      ...(projection.has("classes") &&
        element.classList.length && {
          classes: Array.from(element.classList)
            .slice(0, 16)
            .map((name) => name.slice(0, 96)),
        }),
      ...(projection.has("text") && {
        text: ((element as HTMLElement).innerText ?? "").trim().slice(0, 160),
      }),
      ...(projection.has("rect") && {
        rect: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height },
      }),
      ...(properties.length && {
        styles: Object.fromEntries(
          properties.map((name) => [name, computed.getPropertyValue(name).slice(0, 128)]),
        ),
      }),
    };
    const encoded = JSON.stringify(entry);
    remaining -= encoded.length + 1;
    if (remaining < 0) {
      truncated = true;
      break;
    }
    elements.push(entry);
    nodes.push(element);
    serialized.push(encoded);
  }

  const baselineKey = "__loopBrowserDomQueryBaselines";
  const state = document as Document & {
    __loopBrowserDomQueryBaselines?: { address: string; queries: Map<string, QueryBaseline> };
  };
  if (state[baselineKey]?.address !== address) {
    state[baselineKey] = { address, queries: new Map() };
  }
  const { queries } = state[baselineKey];
  const signature = JSON.stringify([selector, scope, limit, [...projection].sort(), properties]);
  const previous = queries.get(signature);
  queries.delete(signature);

  if (truncated) return { ok: true, value: { elements, truncated } };

  const queryId = Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  queries.set(signature, { queryId, root, nodes, serialized });
  if (queries.size > 4) queries.delete(queries.keys().next().value!);
  const full = { queryId, elements, truncated };
  if (
    !since ||
    previous?.queryId !== since ||
    previous.root !== root ||
    previous.nodes.length !== nodes.length ||
    nodes.some((node, index) => previous.nodes[index] !== node)
  ) {
    return { ok: true, value: full };
  }

  const changes = [];
  for (const [index, element] of elements.entries()) {
    if (serialized[index] !== previous.serialized[index]) changes.push({ index, element });
  }
  const delta = { queryId, baseQueryId: since, changes };
  return {
    ok: true,
    value: JSON.stringify(delta).length < JSON.stringify(full).length ? delta : full,
  };
};

export default queryPage;
