// SPDX-License-Identifier: MIT
/** services/browser/test/ownership.test.ts — session ownership: normalized owner, matching, safe download name, idle lock (purge of start locks). */

import { test } from "node:test";
import assert from "node:assert/strict";
import { safeOwner, ownerFromRequest, safeDownloadName } from "../src/session_util.ts";
import { makeLock, acquireLock, lockIdle } from "../src/session_lock.ts";

test("owner normalized and passed on", () => {
  assert.equal(safeOwner("alice"), "alice");
  assert.equal(safeOwner("../bob"), "bob");
  assert.equal(safeOwner(null), "");
  assert.equal(ownerFromRequest({ body: { owner: "alice" }, query: { owner: "bob" } }), "alice");
  assert.equal(ownerFromRequest({ body: {}, query: { owner: "bob" } }), "bob");
  assert.equal(ownerFromRequest({ body: {}, query: {} }), "");
});

test("download name: never a path", () => {
  assert.equal(safeDownloadName("../../x/rapport.pdf"), "rapport.pdf");
  assert.equal(safeDownloadName(".."), "telechargement");
});

test("lock idle only when nobody holds or awaits it", async () => {
  const l = makeLock();
  assert.equal(lockIdle(l), true);
  const rel = await acquireLock(l, { waitMs: 1000 });
  assert.equal(lockIdle(l), false);
  rel();
  assert.equal(lockIdle(l), true);
});
