const metadataTimeout = 5 * 60_000;
const transferTimeout = 30 * 60_000;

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

type Transfer = { name: string; file: Blob; upload: boolean };

type Options = {
  method?: "GET" | "POST" | "PATCH";
  fields?: URLSearchParams;
  transfer?: Transfer;
  allowMissing?: boolean;
};

const multipart = (file: Blob, name: string, progress: (bytes: number) => void) => {
  // Preserve the known multipart length while observing reads without buffering the installer.
  class UploadFile extends File {
    override stream() {
      return super.stream().pipeThrough(
        new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
          transform(chunk, controller) {
            progress(chunk.byteLength);
            controller.enqueue(chunk);
          },
        }),
      );
    }
  }
  const form = new FormData();
  form.set("file", new UploadFile([file], name));
  return form;
};

const httpError = async (response: Response, label: string) => {
  const code = response.status;
  const message = label + " HTTP " + code;
  if (code === 408 || code === 429 || code >= 500) return new RetryableRequestError(message);
  if (code === 413) return new Error(message + " attachment exceeds the server size limit");
  if (code === 400 || code === 422) {
    const detail = await response.text();
    if (/too large|size limit|exceeds? .*size|文件过大|大小超|不能超过|大小限制/i.test(detail)) {
      return new Error(message + " attachment size limit reported by Gitee");
    }
  }
  if (code === 401 || code === 403) return new Error(message + " access denied");
  return new Error(message);
};

export const createRequest =
  (repository: string, token: string) =>
  async <T>(
    path: string,
    options: Options,
    consume: (response: Response, progress: (bytes: number) => void) => Promise<T>,
  ): Promise<T> => {
    const { method = "GET", fields, transfer, allowMissing } = options;
    const timeout = transfer ? transferTimeout : metadataTimeout;
    const label = transfer
      ? (transfer.upload ? "Upload " : "Verify download ") + transfer.name
      : "Gitee " + method + " " + path;
    const start = Date.now();
    let bytes = 0;
    const progress = (count: number) => {
      bytes += count;
    };
    const report = () => {
      if (!transfer) return;
      const size = transfer.file.size;
      const percent = size ? ((bytes * 100) / size).toFixed(1) : "0";
      const speed = (bytes / 1024 / Math.max(1, (Date.now() - start) / 1000)).toFixed(1);
      console.log(
        label +
          " streamed " +
          bytes +
          "/" +
          size +
          " bytes (" +
          percent +
          "%) at " +
          speed +
          " KiB/s in " +
          elapsed(start),
      );
    };
    const signal = AbortSignal.timeout(timeout);
    const timer = transfer ? setInterval(report, 30_000) : undefined;
    console.log(label + " started, timeout " + timeout / 60000 + " min");
    try {
      const response = await fetch(
        "https://gitee.com/api/v5/repos/" + repository + "/releases" + path,
        {
          method,
          body: transfer?.upload ? multipart(transfer.file, transfer.name, progress) : fields,
          headers: { Authorization: "Bearer " + token },
          redirect: method === "GET" ? "follow" : "error",
          signal,
        },
      );
      console.log(label + " HTTP " + response.status + " after " + elapsed(start));
      if (!response.ok && !(allowMissing && response.status === 404))
        throw await httpError(response, label);
      return await consume(response, progress);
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
    } finally {
      clearInterval(timer);
      report();
    }
  };
