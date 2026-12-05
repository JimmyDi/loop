import type { AgentSession, PermissionTool } from "@loop/coding-agent";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

import { browserArguments, browserParameters, websiteUrl } from "./browser-tool-arguments";
import {
  browserObservationBudgetMs,
  observeBrowserPage,
  openBrowserPage,
} from "./browser-observation";
import { browserApprovalReasons, browserDescription } from "./browser-tool-description";
import type { BrowserTransport } from "./browser-transport";
import { prepareBrowserAction } from "./browser-action";
import type { BrowserHost } from "./browser-host";
import { inspectBrowserFiles, readBrowserFiles, waitForBrowserFiles } from "./browser-upload";

const targetSchema = z.object({ tab: z.string(), origin: z.url(), address: z.url() });
const detailSchema = z.object({
  role: z.string(),
  hint: z.string().optional(),
  interaction: z.enum(["pointer", "dropzone"]).optional(),
  expanded: z.boolean().optional(),
  name: z.string(),
  destination: z.string().nullable(),
  fillable: z.boolean(),
  file: z.object({ accept: z.string(), multiple: z.boolean(), directory: z.boolean() }).optional(),
  form: z.object({ address: z.url(), method: z.literal("get") }).optional(),
});
const tabList = z.object({ tabs: z.array(z.object({ id: z.uuid(), url: websiteUrl })) });

export const createBrowserTool = (
  desktop: BrowserTransport,
  getSession: () => Pick<AgentSession, "sessionId" | "state">,
  select?: BrowserHost["select"],
): PermissionTool => ({
  name: "browser",
  description: browserDescription,
  parameters: browserParameters,
  execute: async (args, outerSignal, approval) => {
    const {
      action: operation,
      ref,
      url: address,
      value,
      paths,
      deltaY,
      locator,
      query,
      tabId,
      waitForText,
      since,
      newTab,
      wait,
      key,
      code,
      modifiers,
      holdMs,
    } = browserArguments.parse(args);
    if (!approval) throw new Error("Browser tool approval context is unavailable");
    const session = getSession();
    if (
      operation !== "snapshot" &&
      operation !== "find" &&
      operation !== "query" &&
      operation !== "list" &&
      session.state.planning?.mode === "plan"
    )
      throw new Error("Browser interactions are unavailable in Plan mode");
    const request = { sessionId: session.sessionId, reference: ref };
    const url = address ? new URL(address) : undefined;
    const { transport, signal } = await prepareBrowserAction(
      select,
      desktop,
      operation === "open" ? { ...request, operation, url: url!.href } : { ...request, operation },
      outerSignal,
      approval,
      session.state.planning?.mode === "plan",
    );
    const tabOperation = operation === "list" || operation === "select" || operation === "close";
    const tab = tabId
      ? tabList
          .parse(await transport({ sessionId: session.sessionId, operation: "list" }, signal))
          .tabs.find((entry) => entry.id === tabId)
      : undefined;
    if (tabId && !tab)
      throw new Error("This browser tab is no longer available in the active chat");
    const observing = operation === "snapshot" || operation === "find" || operation === "query";
    let deadline = performance.now() + browserObservationBudgetMs;
    const inspect = { ...request, operation: "inspect" } as const;
    const target = tabOperation
      ? { origin: tab ? new URL(tab.url).origin : "" }
      : url
        ? { origin: url.origin }
        : targetSchema.parse(
            await (observing
              ? observeBrowserPage(transport, inspect, signal, deadline)
              : transport(inspect, signal)),
          );
    let expected: Record<string, unknown> = target;
    let subject = target.origin;
    if (ref) {
      const detail = detailSchema.parse(
        await transport({ ...request, operation: "describe", expected }, signal),
      );
      if ((operation === "fill" || operation === "typeText") && !detail.fillable)
        throw new Error("This control cannot be filled");
      if ((operation === "setFiles" || operation === "chooseFiles") && !detail.file)
        throw new Error("Find a file input before selecting files");
      if (operation === "dropFiles" && detail.interaction !== "dropzone")
        throw new Error("Find a visible file drop region by its label before dropping files");
      if (
        operation === "setFiles" &&
        paths &&
        (detail.file?.directory || (paths.length > 1 && !detail.file?.multiple))
      )
        throw new Error("The file input does not accept this selection");
      if (operation === "submit" && !detail.form)
        throw new Error(
          "This field has no supported form. Look for a visible submit control or ask the user to submit it.",
        );
      expected = { ...target, ...detail };
      const destination = detail.destination && URL.parse(detail.destination);
      subject += " · " + (detail.name || detail.hint || detail.role);
      if (destination) subject += " → " + destination.origin;
    }
    const files = paths && (await inspectBrowserFiles(paths, signal));
    const keyboard = key && {
      key,
      ...(code && { code }),
      ...(modifiers && { modifiers }),
      ...(holdMs && { holdMs }),
    };
    const approvalStarted = performance.now();
    const decision = await approval.request(
      {
        kind: "browser-use",
        origin: target.origin,
        action: operation,
        arguments: {
          ...(url && { url: url.href }),
          ...(newTab && { newTab }),
          ...(value !== undefined && { value }),
          ...(files && { files: files.map(({ path, name }) => ({ path, name })) }),
          ...(deltaY !== undefined && { deltaY }),
          ...(locator && { locator }),
          ...(query && { query }),
          ...(waitForText && { waitForText }),
          ...keyboard,
          ...(wait !== undefined && { wait }),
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
    deadline += performance.now() - approvalStarted;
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
              ...(files && { files: await readBrowserFiles(files, signal) }),
              ...(deltaY !== undefined && { deltaY }),
              ...(locator && { locator }),
              ...(query && { query }),
              ...(waitForText && { waitForText }),
              ...(since && { since }),
              ...keyboard,
              ...(operation === "find" && { wait: wait === true }),
            };
    const result = observing
      ? await observeBrowserPage(transport, input, signal, deadline)
      : input.operation === "open"
        ? await openBrowserPage(transport, input, signal)
        : await transport(input, signal);
    if (holdMs) await delay(holdMs, undefined, { signal });
    if (operation === "chooseFiles") {
      const selection = await waitForBrowserFiles(transport, { ...request, expected }, signal);
      return [{ type: "text", text: JSON.stringify(selection) }];
    }
    return [{ type: "text", text: JSON.stringify(result) }];
  },
});
