const metadataTimeout = 5 * 60_000;

export class RetryableRequestError extends Error {}

export const retry = async <T>(label: string, action: () => Promise<T>): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    const start = Date.now();
    console.log(label + " attempt " + attempt + "/3");
    try {
      const result = await action();
      console.log(label + " completed in " + elapsed(start));
      return result;
    } catch (error) {
      if (!(error instanceof RetryableRequestError) || attempt === 3) throw error;
      const seconds = attempt * 5;
      console.warn(error.message + "; retrying " + label + " in " + seconds + "s");
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    }
  }
};

const elapsed = (start: number) => ((Date.now() - start) / 1000).toFixed(1) + "s";

type Options = {
  method?: "GET" | "POST" | "PATCH";
  fields?: URLSearchParams;
  allowMissing?: boolean;
};

const httpError = (response: Response, label: string) => {
  const code = response.status;
  const message = label + " HTTP " + code;
  if (code === 408 || code === 429 || code >= 500) return new RetryableRequestError(message);
  if (code === 401 || code === 403) return new Error(message + " access denied");
  return new Error(message);
};

export const createRequest =
  (repository: string, token: string) =>
  async <T>(
    path: string,
    options: Options,
    consume: (response: Response) => Promise<T>,
  ): Promise<T> => {
    const { method = "GET", fields, allowMissing } = options;
    const timeout = metadataTimeout;
    const label = "Gitee " + method + " " + path;
    const start = Date.now();
    const signal = AbortSignal.timeout(timeout);
    console.log(label + " started, timeout " + timeout / 60000 + " min");
    try {
      const response = await fetch(
        "https://gitee.com/api/v5/repos/" + repository + "/releases" + path,
        {
          method,
          body: fields,
          headers: { Authorization: "Bearer " + token },
          redirect: method === "GET" ? "follow" : "error",
          signal,
        },
      );
      console.log(label + " HTTP " + response.status + " after " + elapsed(start));
      if (!response.ok && !(allowMissing && response.status === 404))
        throw httpError(response, label);
      return await consume(response);
    } catch (error) {
      const context = label + " after " + elapsed(start);
      if (signal.aborted || (error instanceof Error && error.name === "TimeoutError")) {
        throw new RetryableRequestError(context + " timed out (limit " + timeout / 60000 + " min)");
      }
      if (error instanceof TypeError || error instanceof SyntaxError) {
        const code = (error.cause as { code?: string } | undefined)?.code;
        const reason = error instanceof SyntaxError ? "invalid JSON" : "network failure";
        const suffix = code && /^(UND_ERR_|E)[A-Z_0-9]{1,32}$/.test(code) ? " " + code : "";
        throw new RetryableRequestError(context + " " + reason + suffix);
      }
      throw error;
    }
  };
