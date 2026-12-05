import { z } from "zod";

import type { BrowserHost } from "../browser-host";
import { HttpError } from "../http/errors";
import { readBody } from "../http/input";

const token = z.uuid();
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("begin"), tabId: z.uuid().optional() }),
  z.object({ action: z.literal("end"), token }),
  z.object({ action: z.literal("preview"), token }),
  z.object({ action: z.literal("heartbeat"), token }),
  z.object({ action: z.literal("click"), token, x: z.number(), y: z.number() }),
  z.object({
    action: z.literal("pointer"),
    token,
    phase: z.enum(["down", "move", "up"]),
    x: z.number(),
    y: z.number(),
  }),
  z.object({ action: z.literal("pointerCancel"), token }),
  z.object({ action: z.literal("scroll"), token, delta: z.number().min(-4_000).max(4_000) }),
  z.object({
    action: z.literal("key"),
    token,
    key: z.enum([
      "Tab",
      "Shift+Tab",
      "Enter",
      "Backspace",
      "Escape",
      "Delete",
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Home",
      "End",
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
    ]),
  }),
  z.object({ action: z.literal("text"), token, text: z.string().min(1).max(2_000) }),
]);

export const browserControlRoutes = (host: BrowserHost) => async (request: Request, url: URL) => {
  if (url.pathname !== "/api/settings/browser/control") return;
  if (request.method !== "POST") throw new HttpError(405, "method_not_allowed");
  const body = await readBody(request);
  const input = command.safeParse(body);
  if (!input.success || typeof body.id !== "string")
    throw new HttpError(400, "invalid_browser_control");
  return Response.json(
    await host.control(body.id, input.data).catch(() => {
      // Browser errors can contain the arguments of a keyboard action.
      throw new HttpError(
        409,
        "browser_control_unavailable",
        "Manual browser control is unavailable. Try again.",
      );
    }),
  );
};
