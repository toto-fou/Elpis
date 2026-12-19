// SPDX-License-Identifier: MIT
/** services/browser/test/session_util.test.ts — bounded pingPage, per-session screenshot quota, slots of sessions; no Playwright, fake pages. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pingPage, planScreenshotQuota, within } from "../src/session_util.ts";

// ── within: a file name never leaves its folder ──

test("within: a name stays under its folder, anything that would leave it is refused", () => {
  assert.equal(within("/tmp/captures", "shot_abc_1.png"), "/tmp/captures/shot_abc_1.png");
  assert.equal(within("/tmp/captures", "compte", "ref.png"), "/tmp/captures/compte/ref.png");
  for (const name of ["../ailleurs.png", "a/../../b.png", "/etc/passwd", "..", ""])
    assert.throws(() => within("/tmp/captures", name), { code: "invalid_name" }, name);
  // A sibling folder with the same prefix is not "within" the folder.
  assert.throws(() => within("/tmp/captures", "../captures-bis/x.png"), { code: "invalid_name" });
});

// ── pingPage ─────────────────────────────────────────────────────────

test("pingPage: page that answers → ok", async () => {
  const page = { evaluate: async () => true };
  assert.equal(await pingPage(page, 1000), "ok");
});

test("pingPage: evaluate that rejects → crashed", async () => {
  const page = {
    evaluate: async () => {
      throw new Error("Target closed");
    },
  };
  assert.equal(await pingPage(page, 1000), "crashed");
});

test("pingPage: context destroyed by a navigation (failed goto) → probed again, ok (not a crash)", async () => {
  let n = 0;
  const page = {
    isClosed: () => false,
    evaluate: async () => {
      if (n++ === 0)
        throw new Error(
          "page.evaluate: Execution context was destroyed, most likely because of a navigation",
        );
      return true;
    },
  };
  assert.equal(await pingPage(page, 2000), "ok");
  assert.equal(n, 2);
});

test("pingPage: closed page, even with a navigation message → crashed", async () => {
  const page = {
    isClosed: () => true,
    evaluate: async () => {
      throw new Error("Execution context was destroyed");
    },
  };
  assert.equal(await pingPage(page, 1000), "crashed");
});

test("pingPage: navigation that does not end in time → frozen", async () => {
  const page = {
    isClosed: () => false,
    evaluate: async () => {
      throw new Error("Execution context was destroyed");
    },
  };
  assert.equal(await pingPage(page, 300), "frozen");
});

test("pingPage: evaluate that never resolves → frozen within the timeout", async () => {
  const page = { evaluate: () => new Promise(() => {}) };
  const t0 = Date.now();
  const verdict = await pingPage(page, 50);
  assert.equal(verdict, "frozen");
  assert.ok(Date.now() - t0 < 1000, "must return quickly");
});

// ── planScreenshotQuota ──────────────────────────────────────────────

function mkEntries(sid: string, kind: string, n: number, { size = 1000, t0 = 1_000_000 } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    name: `${kind}_${sid}_${i}.png`,
    sid,
    mtimeMs: t0 + i,
    size,
  }));
}

test("quota: under the caps → nothing to delete", () => {
  const entries = mkEntries("aaaabbbb-1111", "step", 10);
  assert.deepEqual(planScreenshotQuota(entries, { maxPerSession: 300 }), []);
});

test("quota count: keeps the N newest, deletes the oldest", () => {
  const entries = mkEntries("aaaabbbb-1111", "step", 10);
  const del = planScreenshotQuota(entries, { maxPerSession: 7, maxBytesPerSession: 1e9 });
  // 3 to delete: the oldest mtimes (i = 0,1,2)
  assert.deepEqual(del, ["step_aaaabbbb-1111_0.png", "step_aaaabbbb-1111_1.png", "step_aaaabbbb-1111_2.png"]);
});

test("quota bytes: cuts beyond the volume", () => {
  const entries = mkEntries("aaaabbbb-1111", "shot", 5, { size: 100 });
  // cap 250 bytes → keeps the 2 newest (200), the 3rd exceeds
  const del = planScreenshotQuota(entries, { maxPerSession: 999, maxBytesPerSession: 250 });
  assert.equal(del.length, 3);
  assert.ok(del.includes("shot_aaaabbbb-1111_0.png"));
});

test("quota: per session, not global", () => {
  const entries = [...mkEntries("aaaabbbb-1111", "step", 5), ...mkEntries("ccccdddd-2222", "step", 5)];
  const del = planScreenshotQuota(entries, { maxPerSession: 5, maxBytesPerSession: 1e9 });
  assert.deepEqual(del, []); // 5+5 but 5 max PER session → ok
});

test("quota: live_/smart_/view_ never eligible", () => {
  const entries = [
    { name: "live_aaaabbbb-1111.png", sid: "aaaabbbb-1111", mtimeMs: 1, size: 1e12 },
    { name: "smart_aaaabbbb-1111.png", sid: "aaaabbbb-1111", mtimeMs: 2, size: 1e12 },
    { name: "view_aaaabbbb-1111.png", sid: "aaaabbbb-1111", mtimeMs: 3, size: 1e12 },
  ];
  assert.deepEqual(planScreenshotQuota(entries, { maxPerSession: 1, maxBytesPerSession: 10 }), []);
});

test("quota: vision_ and step_ JPEG eligible (one per inspect, one per step)", () => {
  const entries = [
    ...mkEntries("aaaabbbb-1111", "vision", 3),
    ...mkEntries("aaaabbbb-1111", "step", 3, { t0: 2_000_000 }),
  ].map((e) => ({ ...e, name: e.name.replace(/\.png$/, ".jpg") }));
  const del = planScreenshotQuota(entries, { maxPerSession: 4, maxBytesPerSession: 1e9 });
  assert.deepEqual(del, ["vision_aaaabbbb-1111_0.jpg", "vision_aaaabbbb-1111_1.jpg"]);
});

// ── Slot of a new session: never at the expense of another owner ────
import {
  groupOccupancy,
  childSlots,
  planSessionSlot,
  sessionQuotas,
  sessionEvictable,
} from "../src/session_util.ts";
import type { SlotSession } from "../src/session_util.ts";
import { makeLock } from "../src/session_lock.ts";

const _sessions = (entries: [string, string, number][]) =>
  new Map(entries.map(([sid, owner, t]): [string, SlotSession] => [sid, { owner, lastActivity: t }]));

test("planSessionSlot: under the limits → nothing to evict", () => {
  assert.deepEqual(
    planSessionSlot(_sessions([["a1", "alice", 1]]), "alice", { maxPerOwner: 3, maxPerGroup: 4 }),
    { evict: null, refuse: false },
  );
});

test("planSessionSlot: owner limit reached → ITS oldest gives way", () => {
  const s = _sessions([
    ["a1", "alice", 5],
    ["a2", "alice", 2],
    ["a3", "alice", 9],
  ]);
  assert.deepEqual(planSessionSlot(s, "alice", { maxPerOwner: 3, maxPerGroup: 4 }), {
    evict: "a2",
    refuse: false,
    limit: "owner",
  });
});

// Sessions of an account (`alice`) and of its sub-agents (`alice~t1`… group `alice`).
const _grouped = (entries: [string, string, string, number][]) =>
  new Map(
    entries.map(([sid, owner, group, t]): [string, SlotSession] => [sid, { owner, group, lastActivity: t }]),
  );
const _limits = { maxPerOwner: 3, maxPerGroup: 4 };

test("sessionQuotas: defaults 3/4, group never below the owner limit", () => {
  assert.deepEqual(sessionQuotas({}), { maxPerOwner: 3, maxPerGroup: 4 });
  assert.deepEqual(
    sessionQuotas({ BROWSER_MAX_SESSIONS_PER_OWNER: "5", BROWSER_MAX_SESSIONS_PER_GROUP: "2" }).maxPerGroup,
    5,
  );
  assert.deepEqual(sessionQuotas({ BROWSER_MAX_SESSIONS_PER_GROUP: "x" }).maxPerGroup, 4);
});

test("planSessionSlot: chat session and three parallel web children → the third passes, a fourth is refused", () => {
  const s = _grouped([
    ["c", "alice", "alice", 1],
    ["e1", "alice~t1", "alice", 2],
    ["e2", "alice~t2", "alice", 3],
  ]);
  assert.deepEqual(planSessionSlot(s, "alice~t3", { ..._limits, group: "alice" }), {
    evict: null,
    refuse: false,
  });
  s.set("e3", { owner: "alice~t3", group: "alice", lastActivity: 4 });
  assert.deepEqual(planSessionSlot(s, "alice~t4", { ..._limits, group: "alice" }), {
    evict: null,
    refuse: true,
    cause: "groupe",
  });
  assert.deepEqual(planSessionSlot(s, "alice~t1", { ..._limits, group: "alice" }), {
    evict: "e1",
    refuse: false,
    limit: "group",
  });
});

test("planSessionSlot: children on all their slots → the reserved slot lets the account start", () => {
  const s = _grouped([
    ["e1", "alice~t1", "alice", 1],
    ["e2", "alice~t2", "alice", 2],
    ["e3", "alice~t3", "alice", 3],
  ]);
  assert.deepEqual(childSlots(groupOccupancy(s, "alice"), 4), 3);
  assert.deepEqual(planSessionSlot(s, "alice", { ..._limits, group: "alice" }), {
    evict: null,
    refuse: false,
  });
  assert.deepEqual(planSessionSlot(s, "alice~t4", { ..._limits, group: "alice" }), {
    evict: null,
    refuse: true,
    cause: "groupe",
  });
});

test("planSessionSlot: group full → the account gives up its oldest, never a child's", () => {
  const s = _grouped([
    ["c1", "alice", "alice", 5],
    ["c2", "alice", "alice", 1],
    ["e1", "alice~t1", "alice", 0],
    ["e2", "alice~t2", "alice", 0],
  ]);
  assert.deepEqual(planSessionSlot(s, "alice", { ..._limits, group: "alice" }), {
    evict: "c2",
    refuse: false,
    limit: "group",
  });
});

// ── Cleanup: the account and its sub-agents, never another account ────────
import { sessionsToClean, oldChildSessions } from "../src/session_util.ts";

test("sessionsToClean: the account closes its sessions and its children's, never another account's", () => {
  const s = new Map([
    ["a", { owner: "alice", group: "alice", createdAt: 1 }],
    ["e1", { owner: "s_a1", group: "alice", createdAt: 2 }],
    ["e2", { owner: "s_a2", group: "alice", createdAt: 900 }],
    ["b", { owner: "bob", group: "bob", createdAt: 1 }],
    ["f1", { owner: "s_b1", group: "bob", createdAt: 2 }],
    ["ancien", { owner: "alice", createdAt: 1 }],
  ]);
  assert.deepEqual(sessionsToClean(s, "alice"), ["a", "e1", "e2", "ancien"]);
  assert.deepEqual(sessionsToClean(s, "s_a1"), ["e1"]);
  assert.deepEqual(sessionsToClean(s, ""), []);
  assert.deepEqual(sessionsToClean(s, "carol"), []);
});

test("oldChildSessions: children older than the threshold, never an account session", () => {
  const s = new Map([
    ["a", { owner: "alice", group: "alice", createdAt: 1 }],
    ["e1", { owner: "s_a1", group: "alice", createdAt: 2 }],
    ["e2", { owner: "s_a2", group: "alice", createdAt: 900 }],
    ["f1", { owner: "s_b1", group: "bob", createdAt: 3 }],
    ["ancien", { owner: "alice", createdAt: 1 }],
    ["compte_s", { owner: "s_carol", group: "s_carol", createdAt: 1 }],
    ["sans_groupe", { owner: "s_dave", createdAt: 1 }],
    ["autre_groupe", { owner: "erin", group: "frank", createdAt: 1 }],
    ["vide", null],
  ]);
  assert.deepEqual(oldChildSessions(s, { ageMinMs: 0, now: 1000 }), ["e1", "e2", "f1"]);
  assert.deepEqual(oldChildSessions(s, { ageMinMs: 500, now: 1000 }), ["e1", "f1"]);
  assert.deepEqual(oldChildSessions(s, { ageMinMs: 5000, now: 1000 }), []);
});

test("planSessionSlot: a busy session or one bound to a secret never gives way; an isolated one gives way before the main one; nothing to give → refusal", () => {
  const busy = makeLock();
  busy.held = 1;
  const s = new Map<string, SlotSession>([
    ["main", { owner: "o", lastActivity: 1 }],
    ["iso", { owner: "o", lastActivity: 5, isolated: true }],
    ["occ", { owner: "o", lastActivity: 0, isolated: true, _lock: busy }],
    ["sec", { owner: "o", lastActivity: 0, tls: "strict" }],
  ]);
  const q = { maxPerOwner: 3, maxPerGroup: 10 };
  assert.deepEqual(planSessionSlot(s, "o", q), { evict: "iso", refuse: false, limit: "owner" });
  s.delete("iso");
  s.set("login", { owner: "o", lastActivity: 0, _connexionEnCours: true });
  assert.deepEqual(planSessionSlot(s, "o", q), { evict: "main", refuse: false, limit: "owner" });
  s.delete("main");
  s.set("sec2", { owner: "o", lastActivity: 0, tls: "insecure" });
  assert.deepEqual(planSessionSlot(s, "o", q), {
    evict: null,
    refuse: true,
    cause: "protegees",
    limit: "owner",
    protected: ["occ", "sec", "login", "sec2"],
  });
  assert.equal(sessionEvictable({ owner: "o", _lock: makeLock() }), true);
});
