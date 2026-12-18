import type { PermissionTool } from "@loop/coding-agent";
import { setTimeout as delay } from "node:timers/promises";

import { browserArguments } from "./browser-tool-arguments";
import {
  browserObservationBudgetMs,
  observeBrowserPage,
  openBrowserPage,
} from "./browser-observation";
import { browserApprovalReasons, browserToolDefinition } from "./browser-tool-description";
import type { BrowserReview } from "./browser-review";
import type { BrowserTransport } from "./browser-transport";
import { browserKeyboard, findBrowserTab, prepareBrowserAction } from "./browser-action";
import type { BrowserHost, BrowserToolSession } from "./browser-host";
import { inspectBrowserFiles, readBrowserFiles, waitForBrowserFiles } from "./browser-upload";
import { detailSchema, selectorActionAllowed, targetSchema } from "./browser-page-schemas";
import { screenshotContent } from "./browser-visual";

export const createBrowserTool = (
  desktop: BrowserTransport,
  getSession: () => BrowserToolSession,
  select?: BrowserHost["select"],
  review?: BrowserReview,
): PermissionTool => ({
  name: "browser",
  ...browserToolDefinition,
  execute: async (args, outerSignal, approval) => {
    const {
      action: operation,
      submission,
      ref,
      point,
      color,
      scale,
      requireWebView,
      url: address,
      value,
      paths,
      deltaY,
      locator,
      query,
      tabId,
      waitForText,
      onTimeout,
      since,
      newTab,
      wait,
      key,
      code,
      modifiers,
      holdMs,
      caret,
    } = browserArguments.parse(args);
    if (!approval) throw new Error("Browser tool approval context is unavailable");
    const session = getSession();
    if (operation === "screenshot" && !session.model.input.includes("image"))
      throw new Error("Select a model that accepts images to inspect browser screenshots");
    if (
      session.state.planning?.mode === "plan" &&
      !["snapshot", "screenshot", "find", "query", "list"].includes(operation)
    )
      throw new Error("Browser interactions are unavailable in Plan mode");
    const request = { sessionId: session.sessionId, reference: ref };
    const selectionRequest = { ...request, ...(requireWebView && { requireWebView }) };
    const url = address ? new URL(address) : undefined;
    const { transport: selected, signal } = await prepareBrowserAction(
      select,
      desktop,
      operation === "open"
        ? { ...selectionRequest, operation, url: url!.href }
        : { ...selectionRequest, operation },
      outerSignal,
      approval,
      session.state.planning?.mode === "plan",
    );
    const transport = review?.(selected, submission) ?? selected;
    const tabOperation = operation === "list" || operation === "select" || operation === "close";
    const tab = await findBrowserTab(transport, session.sessionId, tabId, signal);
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
      if (detail.selector && !selectorActionAllowed(operation, detail.fillable))
        throw new Error("Text input requires an editable target for CSS selector references.");
      if ((operation === "fill" || operation === "typeText" || caret) && !detail.fillable)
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
      subject += " · " + (detail.name || detail.hint || detail.selector || detail.role);
      if (destination) subject += " → " + destination.origin;
    }
    const files = paths && (await inspectBrowserFiles(paths, signal));
    const keyboard = browserKeyboard(key, code, modifiers, holdMs);
    const approvalStarted = performance.now();
    const decision = await approval.request(
      {
        kind: "browser-use",
        origin: target.origin,
        action: operation,
        arguments: {
          ...(submission && { submission }),
          ...(url && { url: url.href }),
          ...(newTab && { newTab }),
          ...(value !== undefined && { value }),
          ...(files && { files: files.map(({ path, name }) => ({ path, name })) }),
          ...(deltaY !== undefined && { deltaY }),
          ...(locator && { locator }),
          ...(query && { query }),
          ...(waitForText && { waitForText }),
          ...(onTimeout && { onTimeout }),
          ...keyboard,
          ...(caret && { caret }),
          ...(wait !== undefined && { wait }),
          ...(tab && { tabId: tab.id, url: tab.url }),
          ...(point && { point }),
          ...(color && { color }),
          ...(scale !== undefined && { scale }),
          ...(operation === "submit" && { form: expected.form }),
        },
      },
      browserApprovalReasons[operation] + (subject ? " · " + subject : ""),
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
              ...(point && { point }),
              ...(color && { color }),
              ...(scale !== undefined && { scale }),
              value,
              ...(files && { files: await readBrowserFiles(files, signal) }),
              ...(deltaY !== undefined && { deltaY }),
              ...(locator && { locator }),
              ...(query && { query }),
              ...(waitForText && { waitForText }),
              ...(since && { since }),
              ...keyboard,
              ...(caret && { caret }),
              ...(operation === "find" && { wait: wait === true }),
            };
    const result = observing
      ? await observeBrowserPage(transport, input, signal, deadline, onTimeout)
      : input.operation === "open"
        ? await openBrowserPage(transport, input, signal)
        : await transport(input, signal);
    if (holdMs) await delay(holdMs, undefined, { signal });
    if (operation === "screenshot") return screenshotContent(result, target, color);
    if (operation === "chooseFiles") {
      const selection = await waitForBrowserFiles(transport, { ...request, expected }, signal);
      return [{ type: "text", text: JSON.stringify(selection) }];
    }
    return [{ type: "text", text: JSON.stringify(result) }];
  },
});
