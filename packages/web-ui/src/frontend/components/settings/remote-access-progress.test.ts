import { expect, test } from "vitest";

import { remoteAccessProgress } from "./remote-access-progress";

const status = { supported: true, installed: true, signedIn: true };

test("progress follows the operation's step regardless of display order", () => {
  const stopping = remoteAccessProgress({ ...status, phase: "connected" }, "logout", "login");
  expect(stopping.busyStep).toBe("start");
  expect(stopping.activities.start).toBe("stopping");
  const signingOut = remoteAccessProgress({ ...status, phase: "signing-out" }, undefined, "login");
  expect(signingOut.busyStep).toBe("login");
  expect(signingOut.activities.login).toBe("signing-out");
  const cancel = remoteAccessProgress({ ...status, phase: "installing" }, "stop", "install");
  expect(cancel.busyStep).toBe("install");
});
