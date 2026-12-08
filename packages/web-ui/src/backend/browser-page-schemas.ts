import { z } from "zod";

export const referenceActions = new Set([
  "click",
  "hover",
  "fill",
  "typeText",
  "submit",
  "setFiles",
  "dropFiles",
  "chooseFiles",
]);

export const selectorActionAllowed = (action: string, editable: boolean): boolean =>
  ["click", "hover", "scroll"].includes(action) ||
  (editable && ["fill", "typeText", "press"].includes(action));

export const keyboardOptions = {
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
};

export const websiteUrl = z.url({ protocol: /^https?$/ }).refine((value) => {
  const url = URL.parse(value);
  return url && !url.username && !url.password;
}, "Provide an HTTP(S) URL without embedded credentials.");

export const locatorSchema = z
  .strictObject({
    role: z.string().trim().min(1).max(64).optional(),
    text: z.string().trim().min(1).max(160).optional(),
    selector: z.string().trim().min(1).max(256).optional(),
  })
  .refine(
    ({ role, text, selector }) => (selector ? !role && !text : Boolean(role || text)),
    "Provide role or text, or a CSS selector on its own.",
  );

export const observationOptions = {
  wait: z.boolean().describe("For find only: wait for a matching control when true.").optional(),
  since: z
    .string()
    .regex(/^[a-f0-9]{36}$/i)
    .describe(
      "For snapshot only: previous snapshotId for a compact update. Omit for a full snapshot.",
    )
    .optional(),
  waitForText: z
    .string()
    .trim()
    .min(1)
    .max(160)
    .describe("For snapshot only: wait for this visible text before returning.")
    .optional(),
  onTimeout: z
    .literal("return")
    .describe(
      "For snapshot with waitForText or find with wait: true: return an unmet condition as timedOut: true instead of throwing.",
    )
    .optional(),
};

export const validateObservationOptions = (
  {
    action,
    wait,
    waitForText,
    since,
    onTimeout,
  }: {
    action: string;
    wait?: boolean;
    waitForText?: string;
    since?: string;
    onTimeout?: "return";
  },
  context: z.RefinementCtx,
) => {
  if (wait !== undefined && action !== "find")
    context.addIssue({ code: "custom", path: ["wait"], message: "Only find accepts wait." });
  if (waitForText !== undefined && action !== "snapshot")
    context.addIssue({
      code: "custom",
      path: ["waitForText"],
      message: "Only snapshot accepts waitForText.",
    });
  if (since !== undefined && action !== "snapshot")
    context.addIssue({ code: "custom", path: ["since"], message: "Only snapshot accepts since." });
  if (
    onTimeout &&
    !(action === "snapshot" && waitForText !== undefined) &&
    !(action === "find" && wait === true)
  )
    context.addIssue({
      code: "custom",
      path: ["onTimeout"],
      message: "Only snapshot with waitForText or find with wait: true accepts onTimeout.",
    });
};

export const targetSchema = z.object({ tab: z.string(), origin: z.url(), address: z.url() });
export const screenshotSchema = z.object({
  data: z.base64().max(2_796_204).startsWith("/9j/"),
});
export const detailSchema = z.object({
  role: z.string(),
  hint: z.string().optional(),
  interaction: z.enum(["pointer", "dropzone"]).optional(),
  selector: z.string().optional(),
  expanded: z.boolean().optional(),
  name: z.string(),
  destination: z.string().nullable(),
  fillable: z.boolean(),
  file: z.object({ accept: z.string(), multiple: z.boolean(), directory: z.boolean() }).optional(),
  form: z.object({ address: z.url(), method: z.literal("get") }).optional(),
});
export const tabList = z.object({ tabs: z.array(z.object({ id: z.uuid(), url: websiteUrl })) });
