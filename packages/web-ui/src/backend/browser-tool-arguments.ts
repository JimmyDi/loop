import { z } from "zod";

import { browserDomQuery } from "./browser-dom-query";

import {
  keyboardOptions,
  locatorSchema,
  referenceActions,
  websiteUrl,
} from "./browser-page-schemas";
import { screenshotPoint, validateScreenshotColor, visualColor } from "./browser-visual";

export const browserArguments = z
  .strictObject({
    action: z.enum([
      "open",
      "snapshot",
      "screenshot",
      "query",
      "click",
      "clickAt",
      "hover",
      "fill",
      "typeText",
      "setFiles",
      "dropFiles",
      "chooseFiles",
      "press",
      "submit",
      "scroll",
      "zoom",
      "find",
      "back",
      "forward",
      "reload",
      "list",
      "select",
      "close",
    ]),
    requireWebView: z
      .literal(true)
      .describe("Require the built-in WebView for this run. Disables automatic fallback.")
      .optional(),
    tabId: z.uuid().describe("Tab ID from list. Required for select and close only.").optional(),
    point: screenshotPoint.optional(),
    color: visualColor.optional(),
    scale: z.number().min(0.5).max(2).describe("For zoom only: 1 is 100% page zoom.").optional(),
    query: browserDomQuery
      .describe("Read rendered DOM elements. Required for query only.")
      .optional(),
    locator: locatorSchema
      .describe("For find only: role or text, or a CSS selector from query for click targets.")
      .optional(),
    wait: z.boolean().describe("For find only: wait for a matching control when true.").optional(),
    since: z
      .string()
      .regex(/^[a-f0-9]{36}$/i)
      .describe(
        "For snapshot only: previous snapshotId for a compact update. Omit for a full snapshot.",
      )
      .optional(),
    ...keyboardOptions,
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
      .describe(
        "Fresh control reference. Optional for press and scroll, which can target the page.",
      )
      .optional(),
    caret: z
      .enum(["start", "end"])
      .describe("For typeText or press with an editable ref only: position the caret before input.")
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
      .describe("For page scroll only, specify vertical CSS pixels. Positive scrolls down.")
      .optional(),
  })
  .refine(({ action, url }) => (action === "open") === (url !== undefined), {
    path: ["url"],
    message: "Provide a website address for open only.",
  })
  .superRefine(({ action, query, point }, context) => {
    if ((action === "query") !== (query !== undefined))
      context.addIssue({
        code: "custom",
        path: ["query"],
        message: "Provide query for query only.",
      });
    if ((action === "clickAt") !== (point !== undefined))
      context.addIssue({
        code: "custom",
        path: ["point"],
        message: "Provide point for clickAt only.",
      });
  })
  .superRefine(validateScreenshotColor)
  .refine(({ action, scale }) => (action === "zoom") === (scale !== undefined), {
    path: ["scale"],
    message: "Provide a scale for zoom only.",
  })
  .refine(({ action, newTab }) => newTab === undefined || action === "open", {
    path: ["newTab"],
    message: "Only open accepts newTab.",
  })
  .refine(
    ({ action, ref }) =>
      ["press", "scroll"].includes(action) || referenceActions.has(action) === (ref !== undefined),
    {
      path: ["ref"],
      message:
        "Provide a control reference for click, hover, fill, typeText, press, submit, scroll or file selection only.",
    },
  )
  .refine(({ action, caret, ref }) => !caret || (!!ref && ["press", "typeText"].includes(action)), {
    path: ["caret"],
    message: "Caret placement requires typeText or press with an editable control reference.",
  })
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
  .refine(
    ({ action, deltaY, ref }) =>
      action === "scroll" ? (deltaY === undefined) !== (ref === undefined) : deltaY === undefined,
    {
      path: ["deltaY"],
      message: "For scroll, provide either deltaY for the page or ref to reveal a control.",
    },
  )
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
