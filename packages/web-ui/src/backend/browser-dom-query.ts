import { z } from "zod";

const selector = z.string().trim().min(1).max(512);

export const submissionChecks = z.strictObject({
  account: selector,
  target: selector,
  editor: selector,
  control: selector,
  receipt: selector,
});

export const browserDomQuery = z.strictObject({
  selector: selector.describe(
    "CSS selector for rendered elements. Use :scope > * to inspect direct children.",
  ),
  scope: selector
    .describe("CSS selector for the containing region. Defaults to the page body.")
    .optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(256)
    .describe("Maximum results in DOM order. Defaults to 32.")
    .optional(),
  fields: z
    .array(z.enum(["tag", "id", "classes", "text", "rect"]))
    .max(5)
    .describe(
      "Project only these fields. Use [] with styles for a styles-only query. When supplied, replaces the default fields and the text and rect flags.",
    )
    .optional(),
  text: z
    .boolean()
    .describe("Include visible text for each match, up to 160 characters.")
    .optional(),
  rect: z.boolean().describe("Include viewport-relative bounds in CSS pixels.").optional(),
  styles: z
    .array(z.enum(["background-color", "background-position", "color", "opacity", "transform"]))
    .max(5)
    .describe("Computed visual styles to include in each result.")
    .optional(),
  since: z
    .string()
    .regex(/^[a-f0-9]{36}$/)
    .describe(
      "Previous queryId for the same query. Updates carry zero-based index and replacement element pairs.",
    )
    .optional(),
});

export type BrowserDomQuery = z.infer<typeof browserDomQuery>;
