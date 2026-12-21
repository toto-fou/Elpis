// SPDX-License-Identifier: MIT
/** services/browser/test/securite-jeton-service.test.ts — call token of the service: required on every call; without one, the service does not start. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { startService, skipReason, SERVICE_BUNDLE } from "./helpers/service.ts";

test("without a token: stopped at the start, with a clear message and no socket", async () => {
  assert.ok(
    fs.existsSync(SERVICE_BUNDLE),
    `${SERVICE_BUNDLE} missing: build it first (npm run build:browser)`,
  );
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "elpis-pw-sans-"));
  try {
    const socket = path.join(folder, "s.sock");
    const child = spawn(process.execPath, [SERVICE_BUNDLE], {
      cwd: folder,
      env: { ...process.env, FIREFOX_SERVICE_SOCKET: socket },
    });
    child.stdin.end("\n");
    const [stderr, code] = await Promise.all([text(child.stderr), new Promise((r) => child.once("exit", r))]);
    assert.equal(code, 1);
    assert.match(stderr, /Its call token, on standard input, is required/);
    assert.ok(!fs.existsSync(socket));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a call without the exact token is refused: routes, health and screenshots", async (t) => {
  const reason = await skipReason();
  if (reason) return t.skip(reason);
  const svc = await startService();
  try {
    for (const [method, route] of [
      ["GET", "/health"],
      ["GET", "/sessions?owner=alice"],
      ["POST", "/start"],
      ["GET", "/screenshots/shot_x.png"],
    ] as const)
      for (const headers of [{}, { Authorization: "Bearer wrong" }, { Authorization: svc.token }]) {
        const r = await svc.raw(method, route, { headers });
        assert.equal(r.status, 401, `${method} ${route}`);
        assert.equal(r.body.code, "unauthorized");
      }
    const right = await svc.get("/health");
    assert.equal(right.status, 200);
    assert.equal(right.body.ok, true);
    assert.equal(fs.statSync(svc.socket).mode & 0o777, 0o666);
    // The environment of a process is readable from outside it.
    assert.ok(!fs.readFileSync(`/proc/${svc.pid}/environ`, "utf8").includes(svc.token));
  } finally {
    await svc.stop();
  }
});
