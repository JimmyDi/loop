import { unlink, writeFile } from "node:fs/promises";
import type { AgentSession } from "@loop/coding-agent";
import type { z } from "zod";

import { prepareSubmission, checkDelivery, reserve } from "./browser-submission";
import type { submissionSchema } from "./browser-tool-arguments";
import type { BrowserTransport } from "./browser-transport";

type Submission = z.infer<typeof submissionSchema>;
type Session = Pick<AgentSession, "abort">;
export type BrowserReview = (
  transport: BrowserTransport,
  submission?: Submission,
) => BrowserTransport;

const barriers = new Map([
  ["Browser paused: sign-in required", "Sign in manually"],
  ["Browser paused: verification required", "Complete verification manually"],
  ["Browser paused: access restricted", "Wait until access is restored"],
]);

export const createBrowserReview =
  (agentDir: string, current: () => Session): BrowserReview =>
  (transport, submission) =>
  async (request, signal) => {
    let receipt: string | undefined;
    let observe: (() => Promise<string>) | undefined;
    try {
      if (
        submission &&
        (request.operation === "click" ||
          request.operation === "clickAt" ||
          request.operation === "press" ||
          request.operation === "submit")
      ) {
        if (!request.expected || typeof request.expected.origin !== "string")
          throw new Error("Missing submission origin");
        const origin = request.expected.origin;
        if (submission.checks) {
          const expected = { ...request.expected, submissionCheck: submission };
          observe = prepareSubmission(transport, request.sessionId, expected, signal);
          const status = await observe();
          if (status === "duplicate" || status === "delivered")
            throw new Error("Matching item already visible. Do not resend.");
          if (status !== "ready")
            throw new Error("Not dispatched. Inspect the page and recheck submission " + status);
        }
        signal.throwIfAborted();
        receipt = await reserve(agentDir, origin, submission);
        request = {
          ...request,
          expected: {
            ...request.expected,
            ...(observe && { submissionCheck: submission }),
          },
        };
      }
      signal.throwIfAborted();
      let result: unknown;
      try {
        result = await transport(request, signal);
      } catch (error) {
        signal.throwIfAborted();
        if (!receipt || !(error instanceof Error)) throw error;
        if (error.message === "Submission changed before dispatch") {
          await unlink(receipt);
          receipt = undefined;
          throw error;
        }
        if (barriers.has(error.message)) throw error;
        // A lost response can follow a successful dispatch. Only observe from here.
      }
      if (!receipt) return result;
      const verified = !!observe && (await checkDelivery(observe, signal, barriers));
      if (verified) {
        await writeFile(receipt, "confirmed", { flag: "r+" });
      }
      return {
        ...(typeof result === "object" ? result : {}),
        deliveryVerified: verified,
        ...(!verified && {
          next: "Check the destination for a matching result. Do not resend.",
        }),
      };
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      const instruction = barriers.get(error.message);
      if (!instruction) throw error;
      const stopped = new Error(
        error.message + ". " + instruction + ". No action will be replayed.",
      );
      // Waiting for idle here would deadlock the active tool.
      void current().abort(stopped);
      throw stopped;
    }
  };
