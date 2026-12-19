// SPDX-License-Identifier: MIT
// test/secret_non_conserve.test.ts — une session ouverte pour un secret du coffre ne laisse aucune trace durable : états, HAR et traces refusés (la fermeture après inactivité reste celle de toute session).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

import type { ServiceContext, Session } from "../src/contexte.ts";
import { refusDemarrage } from "../src/routes/demarrage.ts";
import { registerMiscRoutes } from "../src/routes/divers.ts";

const ID = "abcdef12-0000-4000-8000-000000000001";

// Serveur de /save_state sur une session factice ; compte les lectures de son état.
async function sauvegarder(tls: string | null) {
  let lectures = 0;
  const session = {
    owner: "alice",
    page: { evaluate: async () => true },
    tabs: [],
    context: { storageState: async () => ({ cookies: [], origins: [], lecture: ++lectures }) },
    tls,
    lastActivity: Date.now(),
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
    const corps = (await r.json()) as { error?: string; code?: string; state_id?: string; state?: unknown };
    return { statut: r.status, corps, lectures };
  } finally {
    srv.close();
  }
}

test("/save_state : refusé pour une session ouverte pour un secret, son état n'est pas lu", async () => {
  const r = await sauvegarder("strict");
  assert.equal(r.statut, 403);
  assert.equal(r.corps.code, "secret_session_not_saved");
  assert.match(r.corps.error!, /used with a vault secret/);
  assert.equal(r.lectures, 0);
});

test("/save_state : l'état d'une session ordinaire est rendu à l'hôte, qui le garde", async () => {
  const r = await sauvegarder(null);
  assert.equal(r.statut, 200);
  assert.deepEqual(r.corps, {
    status: "saved",
    state_id: ID,
    state: { cookies: [], origins: [], lecture: 1 },
  });
});

test("/start : HAR et trace refusés pour un secret (tls ou liaison), permis sinon", () => {
  for (const option of [{ record_har: true }, { trace: true }]) {
    const refus = refusDemarrage({ url: "about:blank", owner: "alice", tls: "strict", ...option });
    assert.equal(refus?.code, "recording_with_credentials");
    assert.match(refus!.error, /vault secret/);
    assert.equal((refus as { fix?: string }).fix, "Start again without record_har and trace.");
  }
  assert.equal(refusDemarrage({ url: "about:blank", owner: "alice", record_har: true, trace: true }), null);
  assert.equal(
    refusDemarrage({ url: "about:blank", owner: "alice", tls: "strict", record_video: true }),
    null,
  );
});
