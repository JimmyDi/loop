import { createHash, createHmac, randomBytes } from "node:crypto";
import { z } from "zod";

import { screenshotSchema, targetSchema } from "./browser-page-schemas";
import type { BrowserTransport } from "./browser-transport";

export const visualColor = z
  .strictObject({
    rgb: z.tuple([z.int().min(0).max(255), z.int().min(0).max(255), z.int().min(0).max(255)]),
    tolerance: z.int().min(0).max(64),
    minX: z.number().min(0).lt(1).optional(),
    maxX: z.number().gt(0).max(1).optional(),
    minY: z.number().min(0).lt(1).optional(),
    maxY: z.number().gt(0).max(1).optional(),
  })
  .refine(({ minX = 0, maxX = 1 }) => minX < maxX, "minX must be less than maxX.")
  .refine(({ minY = 0, maxY = 1 }) => minY < maxY, "minY must be less than maxY.");

export const validateScreenshotColor = (
  { action, color }: { action: string; color?: z.infer<typeof visualColor> },
  context: z.RefinementCtx,
) => {
  if (color && action !== "screenshot")
    context.addIssue({
      code: "custom",
      path: ["color"],
      message: "Use color with screenshot only.",
    });
};

const normalizedPoint = z.strictObject({ x: z.number().min(0).lt(1), y: z.number().min(0).lt(1) });

export const screenshotPoint = normalizedPoint.extend({
  screenshotId: z.string().regex(/^[a-f0-9]{64}$/),
  expectedColor: visualColor.optional(),
  regionId: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

const regionSchema = z.tuple([
  z.int().positive(),
  z.int().positive(),
  z.array(z.int().min(0).max(255)).min(3).max(3675),
]);

const visualResult = z.object({
  visual: z
    .object({
      colorPoint: normalizedPoint.nullable().optional(),
      pointMatches: z.boolean().optional(),
      region: regionSchema.nullish(),
    })
    .optional(),
});

const screenshotId = (result: unknown, expected: unknown) => {
  const { tab, address } = targetSchema.parse(expected);
  return createHash("sha256")
    .update(JSON.stringify([tab, address]))
    .update(screenshotSchema.parse(result).data)
    .digest("hex");
};

const regionKey = randomBytes(32);
type Color = z.infer<typeof visualColor>;

const regionId = (
  target: unknown,
  id: string,
  { x, y }: z.infer<typeof normalizedPoint>,
  color: Color,
  region: z.infer<typeof regionSchema>,
) => {
  const { tab, address } = targetSchema.parse(target);
  return createHmac("sha256", regionKey)
    .update(JSON.stringify([tab, address, id, x, y, color, region]))
    .digest("hex");
};

export const screenshotContent = (result: unknown, target: unknown, color?: Color) => {
  const { visual } = visualResult.parse(result);
  const id = screenshotId(result, target);
  return [
    { type: "image" as const, mimeType: "image/jpeg", ...screenshotSchema.parse(result) },
    {
      type: "text" as const,
      text: JSON.stringify({
        screenshotId: id,
        colorPoint: visual?.colorPoint,
        ...(color &&
          visual?.colorPoint &&
          visual.region && {
            regionId: regionId(target, id, visual.colorPoint, color, visual.region),
          }),
      }),
    },
  ];
};

export const visualBrowserAction: (transport: BrowserTransport) => BrowserTransport =
  (transport) => async (request, signal) => {
    if (request.operation === "clickAt" && "expected" in request) {
      const { expected, sessionId } = request;
      const point = screenshotPoint.parse(request.point);
      const color = point.expectedColor;
      await transport({ operation: "focusPointer", sessionId, expected }, signal);
      signal.throwIfAborted();
      const current = await transport(
        { operation: "screenshot", sessionId, expected, ...(color && { color, point }) },
        signal,
      );
      const { visual } = visualResult.parse(current);
      if (point.regionId) {
        if (
          !color ||
          !visual?.region ||
          visual.pointMatches !== true ||
          regionId(expected, point.screenshotId, point, color, visual.region) !== point.regionId
        )
          throw new Error("The screenshot target changed. Take a new screenshot before clicking.");
      } else if (screenshotId(current, expected) !== point.screenshotId) {
        throw new Error("The page looks different. Take a new screenshot before clicking.");
      } else if (color && visual?.pointMatches !== true) {
        throw new Error(
          "The screenshot point does not match the expected color. No click was sent.",
        );
      }
      signal.throwIfAborted();
    }
    return transport(request, signal);
  };
