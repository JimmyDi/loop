import { z } from "zod";

import { browserDomQuery } from "./browser-dom-query";

export const websiteUrl = z.url({ protocol: /^https?$/ }).refine((value) => {
  const url = URL.parse(value);
  return url && !url.username && !url.password;
}, "Provide an HTTP(S) URL without embedded credentials.");
const locatorSchema = z
  .strictObject({
    role: z.string().trim().min(1).max(64).optional(),
    text: z.string().trim().min(1).max(160).optional(),
  })
  .refine(({ role, text }) => role !== undefined || text !== undefined, "Provide role or text");
export const browserArguments = z
  .strictObject({
    action: z.enum([
      "open",
      "snapshot",
      "query",
      "click",
      "fill",
      "typeText",
      "setFiles",
      "dropFiles",
      "chooseFiles",
      "press",
      "submit",
      "scroll",
      "find",
      "back",
      "forward",
      "reload",
      "list",
      "select",
      "close",
    ]),
    tabId: z.uuid().describe("Tab ID from list. Required for select and close only.").optional(),
    query: browserDomQuery
      .describe("Read rendered DOM elements. Required for query only.")
      .optional(),
    locator: locatorSchema
      .describe("Role or text for find only. Returns matching control references.")
      .optional(),
    wait: z.boolean().describe("For find only: wait for a matching control when true.").optional(),
    since: z
      .string()
      .regex(/^[a-f0-9]{36}$/i)
      .describe(
        "For snapshot only: previous snapshotId for a compact update. Omit for a full snapshot.",
      )
      .optional(),
    key: z
      .string()
      .min(1)
      .max(64)
      .refine((value) => !/\p{Cc}/u.test(value), "Use a DOM key name for control keys.")
      .describe(
        "For press only: DOM KeyboardEvent.key, such as a, 7, ?, Tab, F12, or MediaPlayPause. Space is also accepted as an alias for a space character.",
      )
      .optional(),
    code: z
      .string()
      .max(64)
      .regex(/^[A-Za-z][A-Za-z0-9]*$/)
      .describe(
        "For press only: physical DOM KeyboardEvent.code, such as KeyA, ShiftRight, or Numpad1. Defaults to a standard mapping when available.",
      )
      .optional(),
    modifiers: z
      .array(z.enum(["Alt", "Control", "Meta", "Shift"]))
      .max(4)
      .describe("For press only: modifier state on the event, e.g. Control for Ctrl+A.")
      .optional(),
    holdMs: z
      .number()
      .int()
      .min(0)
      .max(2000)
      .describe("For press only: hold the key for up to 2000 milliseconds. Omit for a tap.")
      .optional(),
    waitForText: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .describe("For snapshot only: wait for this visible text before returning.")
      .optional(),
    url: websiteUrl.describe("Website address. Required for open only.").optional(),
    newTab: z.boolean().describe("For open only: use a separate tab when it is needed.").optional(),
    ref: z
      .string()
      .regex(/^[a-f0-9]{36}:\d{1,2}$/i)
      .describe("Fresh control reference. Optional for press, which can target the current page.")
      .optional(),
    value: z.string().max(2000).describe("Required for fill and typeText.").optional(),
    paths: z
      .array(z.string().min(1).max(4096))
      .min(1)
      .max(8)
      .describe("Absolute paths to user-specified local files. Required for setFiles or dropFiles.")
      .optional(),
    deltaY: z
      .number()
      .int()
      .min(-4000)
      .max(4000)
      .describe("Vertical CSS pixels. Required for scroll only. Positive scrolls down.")
      .optional(),
  })
  .refine(({ action, url }) => (action === "open") === (url !== undefined), {
    path: ["url"],
    message: "Provide a website address for open only.",
  })
  .refine(({ action, query }) => (action === "query") === (query !== undefined), {
    path: ["query"],
    message: "Provide DOM query options for query only.",
  })
  .refine(({ action, newTab }) => newTab === undefined || action === "open", {
    path: ["newTab"],
    message: "Only open accepts newTab.",
  })
  .refine(
    ({ action, ref }) =>
      action === "press" ||
      ["click", "fill", "typeText", "submit", "setFiles", "dropFiles", "chooseFiles"].includes(
        action,
      ) ===
        (ref !== undefined),
    {
      path: ["ref"],
      message:
        "Provide a control reference for click, fill, typeText, press, submit or file selection only.",
    },
  )
  .refine(
    ({ action, value }) =>
      action === "typeText" ? Boolean(value) : (action === "fill") === (value !== undefined),
    { path: ["value"], message: "Provide text for fill or non-empty text for typeText only." },
  )
  .refine(
    ({ action, paths }) => ["setFiles", "dropFiles"].includes(action) === (paths !== undefined),
    {
      path: ["paths"],
      message: "Provide file paths for setFiles or dropFiles only.",
    },
  )
  .refine(({ action, deltaY }) => (action === "scroll") === (deltaY !== undefined), {
    path: ["deltaY"],
    message: "Provide a vertical delta for scroll only.",
  })
  .refine(({ action, locator }) => (action === "find") === (locator !== undefined), {
    path: ["locator"],
    message: "Provide a locator for find only.",
  })
  .refine(({ locator }) => locator?.role?.toLowerCase() !== "dropzone" || Boolean(locator.text), {
    path: ["locator", "text"],
    message: "Provide the observed visible label when finding a file drop region.",
  })
  .refine(({ action, wait }) => wait === undefined || action === "find", {
    path: ["wait"],
    message: "Only find accepts wait.",
  })
  .refine(({ action, key }) => (action === "press") === (key !== undefined), {
    path: ["key"],
    message: "Provide a key for press only.",
  })
  .refine(
    ({ action, code, modifiers }) =>
      action === "press" || (code === undefined && modifiers === undefined),
    {
      message: "Only press accepts code or modifiers.",
    },
  )
  .refine(({ action, holdMs }) => holdMs === undefined || action === "press", {
    path: ["holdMs"],
    message: "Only press accepts holdMs.",
  })
  .refine(({ action, waitForText }) => waitForText === undefined || action === "snapshot", {
    path: ["waitForText"],
    message: "Only snapshot accepts waitForText.",
  })
  .refine(({ action, since }) => since === undefined || action === "snapshot", {
    path: ["since"],
    message: "Only snapshot accepts since.",
  })
  .refine(
    ({ action, tabId }) => (action === "select" || action === "close") === (tabId !== undefined),
    {
      path: ["tabId"],
      message: "Provide a tab ID for select and close only.",
    },
  );

export const { $schema: _dialect, ...browserParameters } = z.toJSONSchema(browserArguments, {
  target: "draft-7",
});
