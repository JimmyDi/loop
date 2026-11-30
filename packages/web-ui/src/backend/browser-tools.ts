import type { AgentSession, PermissionTool } from "@loop/coding-agent";
import { z } from "zod";

import { browserArguments, browserParameters, websiteUrl } from "./browser-tool-arguments";
import { observeBrowserPage, openBrowserPage } from "./browser-observation";
import { browserApprovalReasons, browserDescription } from "./browser-tool-description";

export type BrowserTransport = (
  request:
    | { sessionId: string; operation: "open"; url: string; newTab?: boolean }
    | {
        sessionId: string;
        operation: "list" | "select" | "close";
        tabId?: string;
        expected?: { url: string };
      }
    | {
        sessionId: string;
        operation:
          | "inspect"
          | "snapshot"
          | "describe"
          | "click"
          | "fill"
          | "press"
          | "submit"
          | "scroll"
          | "find"
          | "back"
          | "forward"
          | "reload";
        expected?: Record<string, unknown>;
        reference?: string;
        value?: string;
        deltaY?: number;
        locator?: { role?: string; text?: string };
        waitForText?: string;
        since?: string;
        wait?: boolean;
        key?: string;
      },
  signal: AbortSignal,
) => Promise<unknown>;

const targetSchema = z.object({ tab: z.string(), origin: z.url(), address: z.url() });
const detailSchema = z.object({
  role: z.string(),
  hint: z.string().optional(),
  interaction: z.literal("pointer").optional(),
  expanded: z.boolean().optional(),
  name: z.string(),
  destination: z.string().nullable(),
  fillable: z.boolean(),
  form: z.object({ address: z.url(), method: z.literal("get") }).optional(),
});
const tabList = z.object({ tabs: z.array(z.object({ id: z.uuid(), url: websiteUrl })) });

export const createBrowserTool = (
  transport: BrowserTransport,
  getSession: () => Pick<AgentSession, "sessionId" | "state">,
): PermissionTool => ({
  name: "browser",
  description: browserDescription,
  parameters: browserParameters,
  execute: async (args, signal, approval) => {
    const {
      action: operation,
      ref,
      url: address,
      value,
      deltaY,
      locator,
      tabId,
      waitForText,
      since,
      newTab,
      wait,
      key,
    } = browserArguments.parse(args);
    if (!approval) throw new Error("Browser tool approval context is unavailable");
    const session = getSession();
    if (
      operation !== "snapshot" &&
      operation !== "find" &&
      operation !== "list" &&
      session.state.planning?.mode === "plan"
    )
      throw new Error("Browser interactions are unavailable in Plan mode");
    const request = { sessionId: session.sessionId, reference: ref };
    const url = address ? new URL(address) : undefined;
    const tabOperation = operation === "list" || operation === "select" || operation === "close";
    const tab = tabId
      ? tabList
          .parse(await transport({ sessionId: session.sessionId, operation: "list" }, signal))
          .tabs.find((entry) => entry.id === tabId)
      : undefined;
    if (tabId && !tab)
      throw new Error("This browser tab is no longer available in the active chat");
    const observing = operation === "snapshot" || operation === "find";
    const inspect = { ...request, operation: "inspect" } as const;
    const target = tabOperation
      ? { origin: tab ? new URL(tab.url).origin : "" }
      : url
        ? { origin: url.origin }
        : targetSchema.parse(
            await (observing
              ? observeBrowserPage(transport, inspect, signal)
              : transport(inspect, signal)),
          );
    let expected: Record<string, unknown> = target;
    let subject = target.origin;
    if (
      operation === "click" ||
      operation === "fill" ||
      operation === "submit" ||
      operation === "press"
    ) {
      const detail = detailSchema.parse(
        await transport({ ...request, operation: "describe", expected }, signal),
      );
      if (operation === "fill" && !detail.fillable)
        throw new Error("This control cannot be filled");
      if (operation === "submit" && !detail.form)
        throw new Error(
          "This field has no supported form. Look for a visible submit control or ask the user to submit it.",
        );
      expected = { ...target, ...detail };
      const destination = detail.destination && URL.parse(detail.destination);
      subject += " · " + (detail.name || detail.hint || detail.role);
      if (destination) subject += " → " + destination.origin;
    }
    const decision = await approval.request(
      {
        kind: "browser-use",
        origin: target.origin,
        action: operation,
        arguments: {
          ...(url && { url: url.href }),
          ...(newTab && { newTab }),
          ...(value !== undefined && { value }),
          ...(deltaY !== undefined && { deltaY }),
          ...(locator && { locator }),
          ...(waitForText && { waitForText }),
          ...(key && { key }),
          ...(wait && { wait }),
          ...(tab && { tabId: tab.id, url: tab.url }),
          ...(operation === "submit" && { form: expected.form }),
        },
      },
      subject
        ? browserApprovalReasons[operation] + " · " + subject
        : browserApprovalReasons[operation],
      signal,
      { timeoutMs: 120_000 },
    );
    if (decision.outcome !== "allowed-once") throw new Error("Browser operation was not approved");
    signal.throwIfAborted();
    const input: Parameters<BrowserTransport>[0] =
      operation === "open"
        ? { sessionId: session.sessionId, operation, url: url!.href, ...(newTab && { newTab }) }
        : tabOperation
          ? {
              sessionId: session.sessionId,
              operation,
              tabId,
              ...(tab && { expected: { url: tab.url } }),
            }
          : {
              ...request,
              operation,
              expected,
              value,
              ...(deltaY !== undefined && { deltaY }),
              ...(locator && { locator }),
              ...(waitForText && { waitForText }),
              ...(since && { since }),
              ...(key && { key }),
              ...(wait && { wait }),
            };
    const result = observing
      ? await observeBrowserPage(transport, input, signal)
      : input.operation === "open"
        ? await openBrowserPage(transport, input, signal)
        : await transport(input, signal);
    return [{ type: "text", text: JSON.stringify(result) }];
  },
});
