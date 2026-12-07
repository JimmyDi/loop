import type { BrowserTransport } from "@loop/web-ui";

export const createBrowserTransport = (send: (message: object) => void | Promise<void>) => {
  const pending = new Map<string, (reply: Record<string, unknown>) => void>();
  const execute: BrowserTransport = (request, signal) => {
    signal.throwIfAborted();
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (settle: () => void) => {
        if (!pending.delete(id)) return;
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        settle();
      };
      const fail = (error: unknown) =>
        finish(() => reject(error ?? new Error("Desktop browser request could not be sent")));
      const cancel = () => fail(signal.reason);
      const timer = setTimeout(
        () => fail(new Error("Desktop browser did not respond")),
        Math.min(request.timeoutMs ?? 8000, 8000),
      );
      signal.addEventListener("abort", cancel, { once: true });
      pending.set(id, (reply) => {
        if (reply.ok === true) finish(() => resolve(reply.value));
        else
          fail(
            new Error(typeof reply.error === "string" ? reply.error : "Browser operation failed"),
          );
      });
      try {
        const sent = send({ event: "browser_use", browserRequestId: id, request });
        void sent?.catch(fail);
      } catch (error) {
        fail(error);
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
