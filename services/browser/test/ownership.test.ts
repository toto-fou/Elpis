// SPDX-License-Identifier: MIT
// Propriété des sessions : normalisation du propriétaire, correspondance,
// nom sûr d'un téléchargement ; verrou « au repos » (purge des verrous de démarrage).

import { test } from "node:test";
import assert from "node:assert/strict";
import { safeOwner, ownerFromRequest, ownerMatches, safeDownloadName } from "../src/session_util.ts";
import { makeLock, acquireLock, lockIdle } from "../src/session_lock.ts";

test("propriétaire normalisé et transmis", () => {
  assert.equal(safeOwner("alice"), "alice");
  assert.equal(safeOwner("../bob"), "bob");
  assert.equal(safeOwner(null), "");
  assert.equal(ownerFromRequest({ body: { owner: "alice" }, query: { owner: "bob" } }), "alice");
  assert.equal(ownerFromRequest({ body: {}, query: { owner: "bob" } }), "bob");
  assert.equal(ownerFromRequest({}), "");
});

test("une session ne se donne qu’à son propriétaire", () => {
  const s = { owner: "alice" };
  assert.equal(ownerMatches(s, "alice"), true);
  assert.equal(ownerMatches(s, "bob"), false);
  assert.equal(ownerMatches(s, ""), false);
  assert.equal(ownerMatches({ owner: null as unknown as string }, ""), false);
  assert.equal(ownerMatches(null, "alice"), false);
});

test("nom d'un téléchargement : jamais un chemin", () => {
  assert.equal(safeDownloadName("../../x/rapport.pdf"), "rapport.pdf");
  assert.equal(safeDownloadName(".."), "telechargement");
});

test("verrou au repos seulement quand personne ne le tient ni ne l’attend", async () => {
  const l = makeLock();
  assert.equal(lockIdle(l), true);
  const rel = await acquireLock(l, { waitMs: 1000 });
  assert.equal(lockIdle(l), false);
  rel();
  assert.equal(lockIdle(l), true);
});
