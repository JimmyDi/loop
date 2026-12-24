import { createServer } from "node:http";
import { once } from "node:events";
import { expect, test, vi } from "vitest";

import { createGateway } from "./gateway";

test("desktop gateway authenticates requests, rewrites origin and protects update commands", async () => {
  const backend = createServer((request, response) =>
    response.end(JSON.stringify(request.headers)),
  );
  backend.listen(0, "127.0.0.1");
  await once(backend, "listening");
  const backendUrl = "http://127.0.0.1:" + (backend.address() as { port: number }).port;
  const action = vi.fn();
  const nativeAction = vi.fn((_mode: string, revision: number) => revision === 1);
  const updateNow = vi.fn((revision: number, tasks: number) => revision === 2 && tasks === 3);
  let pending: Promise<void> | undefined;
  const pendingReads = vi.fn(() => pending);
  const gateway = await createGateway({
    backend: backendUrl,
    pendingReads,
    token: "synthetic-test-token",
    port: 0,
    assets: ".",
    state: () => ({ phase: "idle" }),
    development: { nativeAction, updateNow },
  });
  let phase = "idle";
  const packaged = await createGateway({
    backend: backendUrl,
    token: "synthetic-test-token",
    port: 0,
    state: () => ({ phase, version: "2.0.0" }),
    action,
  });
  const url = "http://127.0.0.1:" + (gateway.address() as { port: number }).port;
  try {
    expect((await fetch(url)).status).toBe(401);
    const login = await fetch(url + "/__desktop/bootstrap?token=synthetic-test-token", {
      redirect: "manual",
    });
    expect(login.status).toBe(303);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const headers = { cookie, origin: url };
    expect((await fetch(url + "//example.test/", { headers })).status).toBe(403);
    const proxied = await (await fetch(url + "/api/workspaces", { headers })).json();
    expect(proxied.origin).toBe(backendUrl);
    expect(proxied.cookie).toBeUndefined();
    const ready = Promise.withResolvers<void>();
    pending = ready.promise;
    pendingReads.mockClear();
    const read = fetch(url + "/api/workspaces", { headers });
    try {
      await vi.waitFor(() => expect(pendingReads).toHaveBeenCalledOnce());
      const write = await fetch(url + "/api/sessions", {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(2000),
      });
      expect(write.status).toBe(200);
      expect((await fetch(url + "/__desktop/state", { headers })).status).toBe(200);
      expect(pendingReads).toHaveBeenCalledOnce();
    } finally {
      ready.resolve();
      pending = undefined;
    }
    expect((await read).status).toBe(200);
    expect(
      (
        await fetch(url + "/__desktop/stop", {
          method: "POST",
          headers: { ...headers, origin: "https://example.test" },
        })
      ).status,
    ).toBe(403);
    expect(updateNow).not.toHaveBeenCalled();
    expect((await fetch(url + "/__desktop/check", { method: "POST", headers })).status).toBe(404);
    expect(action).not.toHaveBeenCalled();
    const stop = (query = "") =>
      fetch(url + "/__desktop/stop" + query, { method: "POST", headers });
    expect((await stop()).status).toBe(400);
    expect(updateNow).not.toHaveBeenCalled();
    expect((await stop("?revision=2&tasks=2")).status).toBe(409);
    expect((await stop("?revision=2&tasks=3")).status).toBe(202);
    expect(updateNow).toHaveBeenLastCalledWith(2, 3);
    const post = (query: string, authenticated = true) =>
      fetch(url + "/__desktop/native?" + query, {
        method: "POST",
        headers: authenticated ? headers : {},
      });
    expect((await post("mode=now&revision=1&tasks=2", false)).status).toBe(401);
    expect((await post("mode=bad&revision=1&tasks=2")).status).toBe(400);
    expect((await post("mode=now&revision=1")).status).toBe(400);
    expect(nativeAction).not.toHaveBeenCalled();
    expect((await post("mode=idle&revision=2&tasks=2")).status).toBe(409);
    expect((await post("mode=now&revision=1&tasks=2")).status).toBe(202);
    expect(nativeAction).toHaveBeenLastCalledWith("now", 1, 2);
    const packagedUrl = "http://127.0.0.1:" + (packaged.address() as { port: number }).port;
    const packagedPost = (path: string) =>
      fetch(packagedUrl + path, { method: "POST", headers: { cookie, origin: packagedUrl } });
    expect((await packagedPost("/__desktop/native?mode=now&revision=1&tasks=2")).status).toBe(404);
    expect((await packagedPost("/__desktop/stop")).status).toBe(202);
    expect(action).toHaveBeenCalledExactlyOnceWith("stop");
    const update = "/__desktop/update?version=2.0.0";
    expect((await packagedPost(update)).status).toBe(409);
    phase = "available";
    expect((await fetch(packagedUrl + update, { method: "POST" })).status).toBe(401);
    expect((await fetch(packagedUrl + update, { method: "POST", headers })).status).toBe(403);
    expect((await packagedPost("/__desktop/update?version=1.0.0")).status).toBe(409);
    expect(action).toHaveBeenCalledOnce();
    expect((await packagedPost(update)).status).toBe(202);
    expect(action).toHaveBeenLastCalledWith("update:2.0.0");
  } finally {
    gateway.closeAllConnections();
    packaged.closeAllConnections();
    backend.closeAllConnections();
    await Promise.all([
      new Promise<void>((resolve) => gateway.close(() => resolve())),
      new Promise<void>((resolve) => packaged.close(() => resolve())),
      new Promise<void>((resolve) => backend.close(() => resolve())),
    ]);
  }
});
