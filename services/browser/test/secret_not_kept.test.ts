// SPDX-License-Identifier: MIT
/** services/browser/test/secret_not_kept.test.ts — a session opened for a vault secret leaves no durable trace: states, HAR and traces refused (closing after inactivity stays that of any session). */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

import type { ServiceContext, Session } from "../src/contexte.ts";
import { startRefusal } from "../src/routes/start.ts";
import { registerMiscRoutes } from "../src/routes/misc.ts";
import { makeLock } from "../src/session_lock.ts";

const ID = "abcdef12-0000-4000-8000-000000000001";

// Server of /save_state on a fake session; counts the reads of its state.
async function saveState(tls: string | null) {
  let reads = 0;
  const session = {
    id: ID,
    owner: "alice",
    page: { evaluate: async () => true },
    tabs: [],
    context: { storageState: async () => ({ cookies: [], origins: [], read: ++reads }) },
    tls,
    lastActivity: Date.now(),
    _lock: makeLock(),
  } as unknown as Session;
  const ctx = { sessions: new Map([[ID, session]]) } as unknown as ServiceContext;
  const app = express();
  app.use(express.json());
  registerMiscRoutes(app, ctx);
  const srv = http.createServer(app as unknown as http.RequestListener).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  try {
    const r = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/save_state`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session_id: ID, owner: "alice" }),
    });
    const body = (await r.json()) as { error?: string; code?: string; state_id?: string; state?: unknown };
    return { status: r.status, body, reads };
  } finally {
    srv.close();
  }
}

test("/save_state: refused for a session opened for a secret, its state is not read", async () => {
  const r = await saveState("strict");
  assert.equal(r.status, 403);
  assert.equal(r.body.code, "secret_session_not_saved");
  assert.match(r.body.error!, /used with a vault secret/);
  assert.equal(r.reads, 0);
});

test("/save_state: the state of an ordinary session goes back to the host, which keeps it", async () => {
  const r = await saveState(null);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    status: "saved",
    state_id: ID,
    state: { cookies: [], origins: [], read: 1 },
  });
});

test("/start: HAR and trace refused for a secret (tls or binding), allowed otherwise", () => {
  for (const option of [{ record_har: true }, { trace: true }]) {
    const refusal = startRefusal({ url: "about:blank", owner: "alice", tls: "strict", ...option });
    assert.equal(refusal?.code, "recording_with_credentials");
    assert.match(refusal!.error, /vault secret/);
    assert.equal((refusal as { fix?: string }).fix, "Start again without record_har and trace.");
  }
  assert.equal(startRefusal({ url: "about:blank", owner: "alice", record_har: true, trace: true }), null);
  assert.equal(startRefusal({ url: "about:blank", owner: "alice", tls: "strict", record_video: true }), null);
});
