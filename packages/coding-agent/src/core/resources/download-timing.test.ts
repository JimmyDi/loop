import { channel } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { expect, test } from "vitest";
import { readResourceBody } from "./download-request";
import { type DownloadEvent, timedRequest, transferEvents } from "./download-timing";

test("a failed lookup stays in DNS and releases listeners", async () => {
  const socket = new EventEmitter();
  const events: DownloadEvent[] = [];
  const run = () =>
    timedRequest(async () => {
      channel("net.client.socket").publish({ socket });
      const error = new Error("private-marker");
      socket.emit("lookup", error);
      throw error;
    });
  await expect(transferEvents.run((e) => events.push(e), run)).rejects.toThrow();
  expect(events.at(-1)).toMatchObject({ kind: "error", phase: "dns", dnsMs: expect.any(Number) });
  expect(socket.eventNames()).toHaveLength(0);
});

test("a stalled stream records the body phase even when cancellation resolves read", async () => {
  const controller = new AbortController();
  const events: DownloadEvent[] = [];
  const response = new Response(new ReadableStream());
  const task = transferEvents.run(
    (e) => events.push(e),
    () => readResourceBody(response, controller.signal, () => {}),
  );
  controller.abort(new Error("download_timeout"));
  await expect(task).rejects.toThrow("download_timeout");
  expect(events.at(-1)).toMatchObject({
    kind: "error",
    phase: "body",
    elapsedMs: expect.any(Number),
  });
});

test("reports elapsed time in the failed TLS handshake", async () => {
  const events: DownloadEvent[] = [];
  const socket = new EventEmitter();
  const work = () =>
    timedRequest(async () => {
      channel("net.client.socket").publish({ socket });
      socket.emit("connect");
      throw new Error("CERT_HAS_EXPIRED");
    });
  await expect(transferEvents.run((e) => events.push(e), work)).rejects.toThrow();
  expect(events.at(-1)).toMatchObject({ phase: "tls", tlsMs: expect.any(Number) });
  expect(events.at(-1)?.dnsMs).toBeUndefined();
});
