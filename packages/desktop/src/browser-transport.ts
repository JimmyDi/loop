import type { BrowserTransport } from "@loop/web-ui";

export const createBrowserTransport = (send: (message: object) => void | Promise<void>) => {
  const pending = new Map<string, (reply: Record<string, unknown>) => void>();
  const execute: BrowserTransport = (request, signal) => {
    signal.throwIfAborted();
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (error?: unknown, value?: unknown) => {
        if (!pending.delete(id)) return;
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        if (error !== undefined) reject(error);
        else resolve(value);
      };
      const cancel = () => finish(signal.reason);
      const timer = setTimeout(
        () => finish(new Error("Desktop browser did not respond")),
        Math.min(request.timeoutMs ?? 8000, 8000),
      );
      signal.addEventListener("abort", cancel, { once: true });
      pending.set(id, (reply) => {
        if (reply.ok === true) finish(undefined, reply.value);
        else
          finish(
            new Error(typeof reply.error === "string" ? reply.error : "Browser operation failed"),
          );
      });
      try {
        const sent = send({ event: "browser_use", browserRequestId: id, request });
        void sent?.catch((error) => finish(error));
      } catch (error) {
        finish(error);
      }
    });
  };
  const receive = (reply: Record<string, unknown>) => {
    if (reply.action !== "browser_result" || typeof reply.browserRequestId !== "string")
      return false;
    pending.get(reply.browserRequestId)?.(reply);
    return true;
  };
  return { execute, receive };
};
