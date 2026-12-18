import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

import { buildBrowserPageScripts } from "../scripts/browser-page-build";
import { createChromiumGuard } from "./chromium-guard";
import { createHeadlessBrowser } from "./headless-browser";

test.runIf(process.env.LOOP_TEST_CHROMIUM === "1")(
  "opens, reads, fills and manually controls a real Chromium page",
  async () => {
    const data = await mkdtemp(join(tmpdir(), "loop-browser-"));
    const server = createServer((request, response) => {
      if (request.url === "/unavailable") {
        response.destroy();
        return;
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=UTF-8" });
      response.end(
        '<title>Browser fixture</title><span id="account">Demo</span><span id="target">Group</span><output id="receipt"></output><label for="example">Example</label><input id="example"><button onclick="document.title = document.querySelector(\'#example\').value; document.querySelector(&quot;#receipt&quot;).textContent=document.title; document.querySelector(&quot;#example&quot;).value=&quot;&quot;">Send</button>' +
          '<input type="range" value="0" style="position:fixed;left:40px;top:80px;width:200px;height:20px;margin:0" onchange="document.title = Number(this.value) > 50 ? &quot;Dragged&quot; : &quot;Unchanged&quot;">' +
          '<input type="tel" style="position:fixed;left:40px;top:120px;width:200px;height:30px" onkeyup="if (this.value === &quot;74&quot;) document.title += &quot; and typed&quot;">' +
          '<style>#card{position:absolute;top:1200px;width:160px;height:80px}#card button{visibility:hidden}#card:hover button{visibility:visible}</style><div id="card"><button onclick="document.title = &quot;Cover opened&quot;">Edit cover</button></div>' +
          '<div id="shell" style="position:fixed;left:75vw;top:75vh;width:20vw;height:15vh"></div><script>const button=document.createElement("button");button.textContent="Confirm";button.style="width:100%;height:100%";button.onclick=(e)=>{if(e.isTrusted)document.title="Shadow button activated"};document.querySelector("#shell").attachShadow({mode:"closed"}).append(button)</script>',
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test server address");
    const url = "http://127.0.0.1:" + address.port + "/";
    const guardian = createChromiumGuard(new URL("./chromium-guardian.ts", import.meta.url), {
      execArgv: ["--import", import.meta.resolve("tsx")],
    });
    const scripts = join(data, "browser-scripts");
    await buildBrowserPageScripts(scripts);
    const host = await createHeadlessBrowser({
      data,
      scripts,
      desktop: async () => ({ reason: "locked" }),
      launch: guardian.launch,
    });
    try {
      const sessionId = "synthetic-chat";
      const request = { sessionId, operation: "open", url } as const;
      const signal = new AbortController().signal;
      const selected = await host.select(request, signal);
      await selected.execute(request, signal);
      await expect(
        selected.execute({ ...request, url: url + "unavailable", newTab: true }, signal),
      ).rejects.toThrow();
      expect(host.snapshot().sessions[0]?.tabs).toBe(1);
      const target = (await selected.execute(
        { sessionId: sessionId, operation: "inspect" },
        signal,
      )) as Record<string, unknown>;
      const snapshotRequest = {
        sessionId: sessionId,
        operation: "snapshot",
        expected: target,
      } as const;
      const snapshot = async () => {
        let result: { title?: string; controls?: { ref: string; name: string }[] } = {};
        await vi.waitFor(async () => {
          result = (await selected.execute(snapshotRequest, signal)) as typeof result;
          expect(result.title).toBeTruthy();
        });
        return result;
      };
      const first = await snapshot();
      expect(first.title).toBe("Browser fixture");
      const capture = await selected.execute(
        { ...snapshotRequest, operation: "screenshot" },
        signal,
      );
      expect(capture).toMatchObject({ data: expect.stringContaining("/9j/") });
      expect(first.controls?.some(({ name }) => name === "Confirm")).toBe(false);
      await selected.execute(
        {
          ...snapshotRequest,
          operation: "clickAt",
          point: { screenshotId: "a".repeat(64), x: 0.85, y: 0.8 },
        },
        signal,
      );
      expect((await snapshot()).title).toBe("Shadow button activated");
      const editSnapshot = await snapshot();
      const field = editSnapshot.controls?.find((control) => control.name === "Example")?.ref;
      expect(field).toBeTruthy();
      const describe = async (reference: string | undefined) =>
        (await selected.execute(
          { sessionId: sessionId, operation: "describe", reference, expected: target },
          signal,
        )) as Record<string, unknown>;
      await selected.execute(
        {
          sessionId: sessionId,
          operation: "fill",
          reference: field,
          expected: { ...target, ...(await describe(field)) },
          value: "Filled value",
        },
        signal,
      );
      const submissionCheck = {
        account: "Demo",
        target: "Group",
        content: "Filled value",
        checks: {
          account: "#account",
          target: "#target",
          editor: "#example",
          control: "body > button",
          receipt: "#receipt",
        },
      };
      const check = () =>
        selected.execute(
          {
            sessionId,
            operation: "query",
            expected: { ...target, submissionCheck },
            query: { selector: "body", fields: [] },
          },
          signal,
        );
      expect(await check()).toEqual({ submissionStatus: "ready" });
      const apply = (await snapshot()).controls?.find(({ name }) => name === "Send")?.ref;
      await selected.execute(
        {
          sessionId: sessionId,
          operation: "click",
          reference: apply,
          expected: {
            ...target,
            ...(await describe(apply)),
          },
        },
        signal,
      );
      expect(await check()).toEqual({ submissionStatus: "delivered" });
      expect((await snapshot()).title).toBe("Filled value");
      expect((await snapshot()).controls?.some(({ name }) => name === "Edit cover")).toBe(false);
      const {
        controls: [card],
      } = (await selected.execute(
        { ...snapshotRequest, operation: "find", locator: { selector: "#card" } },
        signal,
      )) as { controls: { ref: string }[] };
      await expect(
        selected.execute(
          {
            ...snapshotRequest,
            operation: "hover",
            reference: card!.ref,
            expected: { ...target, ...(await describe(card!.ref)) },
          },
          signal,
        ),
      ).resolves.toEqual({ performed: "hover" });
      await vi.waitFor(async () => {
        const state = await snapshot();
        expect(state.title).toBe("Filled value");
        expect(state.controls?.some(({ name }) => name === "Edit cover")).toBe(true);
      });
      await selected.execute({ ...snapshotRequest, operation: "scroll", deltaY: -2000 }, signal);
      await selected.execute({ ...request, url: url + "?second", newTab: true }, signal);
      const [firstTab, secondTab] = host.snapshot().sessions[0]?.tabDetails ?? [];
      expect(firstTab?.site).toBe(address.address + ":" + address.port);
      expect(secondTab?.id).toBeTruthy();
      await expect(
        host.control(sessionId, { action: "begin", tabId: crypto.randomUUID() }),
      ).rejects.toThrow();
      const { token } = (await host.control(sessionId, {
        action: "begin",
        tabId: firstTab!.id,
      })) as {
        token: string;
      };
      expect(host.snapshot().sessions[0]?.status).toBe("takeover");
      expect(selected.signal?.aborted).toBe(true);
      await expect(host.control(sessionId, { action: "heartbeat", token })).resolves.toEqual({});
      const firstPreview = await host.control(sessionId, { action: "preview", token });
      expect(firstPreview).toMatchObject({ width: 1280, image: expect.any(String) });
      await host.control(sessionId, { action: "pointer", token, phase: "down", x: 48, y: 90 });
      await host.control(sessionId, {
        action: "pointer",
        token,
        phase: "move",
        x: 180,
        y: 90,
      });
      await host.control(sessionId, { action: "pointer", token, phase: "up", x: 190, y: 90 });
      await host.control(sessionId, {
        action: "pointer",
        token,
        phase: "down",
        x: 70,
        y: 135,
      });
      await host.control(sessionId, { action: "pointer", token, phase: "up", x: 70, y: 135 });
      await host.control(sessionId, { action: "key", token, key: "7" });
      await host.control(sessionId, { action: "key", token, key: "4" });
      await host.control(sessionId, { action: "end", token });
      await selected.execute(
        { operation: "select", sessionId: sessionId, tabId: firstTab!.id, expected: { url } },
        signal,
      );
      expect((await snapshot()).title).toBe("Dragged and typed");
      const secondControl = (await host.control(sessionId, {
        action: "begin",
        tabId: secondTab!.id,
      })) as { token: string };
      await expect(
        host.control(sessionId, { action: "preview", token: secondControl.token }),
      ).resolves.not.toEqual(firstPreview);
      await host.control(sessionId, { action: "end", token: secondControl.token });
      expect(host.snapshot().sessions[0]?.status).toBe("running");
    } finally {
      await host.shutdown();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
      await rm(data, { recursive: true, force: true });
    }
  },
  25_000,
);
