import { z } from "zod";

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
      "click",
      "fill",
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
      .enum(["Enter", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"])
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
      .describe("Fresh control reference for click, fill, press or submit.")
      .optional(),
    value: z.string().max(2000).describe("Text to enter. Required for fill only.").optional(),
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
  .refine(({ action, newTab }) => newTab === undefined || action === "open", {
    path: ["newTab"],
    message: "Only open accepts newTab.",
  })
  .refine(
    ({ action, ref }) =>
      (action === "click" || action === "fill" || action === "press" || action === "submit") ===
      (ref !== undefined),
    {
      path: ["ref"],
      message: "Provide a control reference for click, fill, press or submit only.",
    },
  )
  .refine(({ action, value }) => (action === "fill") === (value !== undefined), {
    path: ["value"],
    message: "Provide text for fill only.",
  })
  .refine(({ action, deltaY }) => (action === "scroll") === (deltaY !== undefined), {
    path: ["deltaY"],
    message: "Provide a vertical delta for scroll only.",
  })
  .refine(({ action, locator }) => (action === "find") === (locator !== undefined), {
    path: ["locator"],
    message: "Provide a locator for find only.",
  })
  .refine(({ action, wait }) => wait === undefined || action === "find", {
    path: ["wait"],
    message: "Only find accepts wait.",
  })
  .refine(({ action, key }) => (action === "press") === (key !== undefined), {
    path: ["key"],
    message: "Provide a key for press only.",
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
