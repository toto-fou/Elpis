// SPDX-License-Identifier: MIT
/** services/browser/test/session_util.test.ts — bounded pingPage, per-session screenshot quota, slots of sessions; no Playwright, fake pages. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeLock } from "../src/session_lock.ts";
import {
  childSlots,
  groupOccupancy,
  oldChildSessions,
  pingPage,
  planScreenshotQuota,
  planSessionSlot,
  sessionsToClean,
} from "../src/session_util.ts";
import type { SlotSession } from "../src/session_util.ts";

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
  assert.deepEqual(planScreenshotQuota(entries, { maxPerSession: 300, maxBytesPerSession: 1e9 }), []);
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

test("quota: vision_ and step_ JPEG eligible (one per inspect, one per step)", () => {
  const entries = [
    ...mkEntries("aaaabbbb-1111", "vision", 3),
    ...mkEntries("aaaabbbb-1111", "step", 3, { t0: 2_000_000 }),
  ].map((e) => ({ ...e, name: e.name.replace(/\.png$/, ".jpg") }));
  const del = planScreenshotQuota(entries, { maxPerSession: 4, maxBytesPerSession: 1e9 });
  assert.deepEqual(del, ["vision_aaaabbbb-1111_0.jpg", "vision_aaaabbbb-1111_1.jpg"]);
});

// ── Slot of a new session: never at the expense of another owner ────

/** Map of sessions, each given by what its test is about. */
const sessionsOf = (entries: Record<string, Partial<SlotSession>>) =>
  new Map(
    Object.entries(entries).map(([sid, s]): [string, SlotSession] => {
      const owner = s.owner ?? "alice";
      return [
        sid,
        {
          group: owner,
          createdAt: 1,
          lastActivity: 0,
          isolated: false,
          tls: null,
          _lock: makeLock(),
          ...s,
          owner,
        },
      ];
    }),
  );
const limits = { maxPerOwner: 3, maxPerGroup: 4, group: "alice" };

test("planSessionSlot: under the limits → nothing to evict", () => {
  assert.deepEqual(planSessionSlot(sessionsOf({ a1: {} }), "alice", limits), { evict: null, refuse: false });
});

test("planSessionSlot: owner limit reached → ITS oldest gives way", () => {
  const s = sessionsOf({ a1: { lastActivity: 5 }, a2: { lastActivity: 2 }, a3: { lastActivity: 9 } });
  assert.deepEqual(planSessionSlot(s, "alice", limits), { evict: "a2", refuse: false, limit: "owner" });
});

// Sessions of an account (`alice`) and of its sub-agents (`alice~t1`… group `alice`).
test("planSessionSlot: chat session and three parallel web children → the third passes, a fourth is refused", () => {
  const entries = {
    c: {},
    e1: { owner: "alice~t1", group: "alice" },
    e2: { owner: "alice~t2", group: "alice" },
  };
  assert.deepEqual(planSessionSlot(sessionsOf(entries), "alice~t3", limits), { evict: null, refuse: false });
  const s = sessionsOf({ ...entries, e3: { owner: "alice~t3", group: "alice" } });
  assert.deepEqual(planSessionSlot(s, "alice~t4", limits), { evict: null, refuse: true, cause: "groupe" });
  assert.deepEqual(planSessionSlot(s, "alice~t1", limits), { evict: "e1", refuse: false, limit: "group" });
});

test("planSessionSlot: children on all their slots → the reserved slot lets the account start", () => {
  const s = sessionsOf({
    e1: { owner: "alice~t1", group: "alice" },
    e2: { owner: "alice~t2", group: "alice" },
    e3: { owner: "alice~t3", group: "alice" },
  });
  assert.deepEqual(childSlots(groupOccupancy(s, "alice"), 4), 3);
  assert.deepEqual(planSessionSlot(s, "alice", limits), { evict: null, refuse: false });
  assert.deepEqual(planSessionSlot(s, "alice~t4", limits), { evict: null, refuse: true, cause: "groupe" });
});

test("planSessionSlot: group full → the account gives up its oldest, never a child's", () => {
  const s = sessionsOf({
    c1: { lastActivity: 5 },
    c2: { lastActivity: 1 },
    e1: { owner: "alice~t1", group: "alice" },
    e2: { owner: "alice~t2", group: "alice" },
  });
  assert.deepEqual(planSessionSlot(s, "alice", limits), { evict: "c2", refuse: false, limit: "group" });
});

test("planSessionSlot: a busy session or one bound to a secret never gives way; an isolated one gives way before the main one; nothing to give → refusal", () => {
  const busy = makeLock();
  busy.held = 1;
  const protectedOnes = { occ: { isolated: true, _lock: busy }, sec: { tls: "strict" } };
  const main = { main: { lastActivity: 1 } };
  const q = { ...limits, maxPerGroup: 10 };
  const iso = sessionsOf({ ...main, iso: { lastActivity: 5, isolated: true }, ...protectedOnes });
  assert.deepEqual(planSessionSlot(iso, "alice", q), { evict: "iso", refuse: false, limit: "owner" });
  const login = { login: { _connexionEnCours: true } };
  assert.deepEqual(planSessionSlot(sessionsOf({ ...main, ...protectedOnes, ...login }), "alice", q), {
    evict: "main",
    refuse: false,
    limit: "owner",
  });
  const none = sessionsOf({ ...protectedOnes, ...login, sec2: { tls: "insecure" } });
  assert.deepEqual(planSessionSlot(none, "alice", q), {
    evict: null,
    refuse: true,
    cause: "protegees",
    limit: "owner",
    protected: ["occ", "sec", "login", "sec2"],
  });
});

// ── Cleanup: the account and its sub-agents, never another account ────────

const mixed = sessionsOf({
  a: {},
  e1: { owner: "s_a1", group: "alice", createdAt: 2 },
  e2: { owner: "s_a2", group: "alice", createdAt: 900 },
  b: { owner: "bob" },
  f1: { owner: "s_b1", group: "bob", createdAt: 3 },
  // An account whose name looks like a child's.
  c: { owner: "s_carol" },
});

test("sessionsToClean: the account closes its sessions and its children's, never another account's", () => {
  assert.deepEqual(sessionsToClean(mixed, "alice"), ["a", "e1", "e2"]);
  assert.deepEqual(sessionsToClean(mixed, "s_a1"), ["e1"]);
  assert.deepEqual(sessionsToClean(mixed, "carol"), []);
});

test("oldChildSessions: children older than the threshold, never an account session", () => {
  assert.deepEqual(oldChildSessions(mixed, 0, 1000), ["e1", "e2", "f1"]);
  assert.deepEqual(oldChildSessions(mixed, 500, 1000), ["e1", "f1"]);
  assert.deepEqual(oldChildSessions(mixed, 5000, 1000), []);
});
