import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { z } from "zod";

import type { submissionSchema } from "./browser-tool-arguments";
import type { BrowserTransport } from "./browser-transport";

type Submission = z.infer<typeof submissionSchema>;

export const reserve = async (agentDir: string, origin: string, submission: Submission) => {
  const directory = join(agentDir, "browser-submissions");
  const identity = [
    origin,
    submission.kind,
    submission.account,
    submission.target,
    submission.content,
  ].map((part) => part.normalize("NFC").replaceAll("\r\n", "\n").trim());
  const digest = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, digest);
  try {
    await writeFile(path, "pending", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new Error("Submission already attempted. Verify the existing result. Do not resend.");
  }
  return path;
};

export const prepareSubmission =
  (
    transport: BrowserTransport,
    sessionId: string,
    expected: Record<string, unknown>,
    signal: AbortSignal,
  ) =>
  async () => {
    signal.throwIfAborted();
    const result = await transport(
      {
        sessionId,
        operation: "query",
        expected,
        query: { selector: "body", fields: [], limit: 1 },
      },
      signal,
    );
    if (
      result &&
      typeof result === "object" &&
      "submissionStatus" in result &&
      typeof result.submissionStatus === "string"
    )
      return result.submissionStatus;
    return "page";
  };

export const checkDelivery = async (
  observe: () => Promise<string>,
  signal: AbortSignal,
  barriers: ReadonlyMap<string, string>,
) => {
  let previous = false;
  for (const ms of [0, 200, 400, 800, 1600, 2000]) {
    if (ms) await delay(ms, undefined, { signal });
    let status: string;
    try {
      status = await observe();
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && barriers.has(error.message)) throw error;
      previous = false;
      continue;
    }
    if (status === "delivered" && previous) return true;
    previous = status === "delivered";
    if (status === "account" || status === "target" || status === "selector") break;
  }
  return false;
};
