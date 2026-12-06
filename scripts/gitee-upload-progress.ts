export const trackGiteeUpload = (
  blob: Blob,
  filename: string,
  log: (message: string) => void = (message) => process.stdout.write(message + "\n"),
) => {
  const started = performance.now();
  let bytesRead = 0;
  let fileRead = false;

  const report = (phase: string) => {
    const seconds = Math.round((performance.now() - started) / 1000);
    log(
      filename +
        ": " +
        phase +
        " (" +
        bytesRead +
        "/" +
        blob.size +
        " file bytes read, " +
        seconds +
        "s)",
    );
  };

  class UploadFile extends File {
    override stream(): ReturnType<File["stream"]> {
      return super.stream().pipeThrough(
        new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
          transform(chunk, controller) {
            bytesRead += chunk.byteLength;
            if (bytesRead === chunk.byteLength) report("HTTP client started reading the file");
            controller.enqueue(chunk);
          },
          flush() {
            fileRead = true;
            report("HTTP client read the entire file, waiting for the Gitee response");
          },
        }),
      );
    }
  }

  const file = new UploadFile([blob], filename);
  report("starting Gitee upload request");
  const heartbeat = setInterval(() => {
    const phase = fileRead
      ? "still waiting for the Gitee response"
      : "waiting for the HTTP client to read the file";
    report(phase);
  }, 15_000);
  heartbeat.unref();

  return {
    file,
    response: (status: number) => report("Gitee returned HTTP " + status),
    failed: () => report("upload request ended before an HTTP response"),
    stop: () => clearInterval(heartbeat),
  };
};
