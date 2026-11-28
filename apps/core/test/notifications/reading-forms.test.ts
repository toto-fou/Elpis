// SPDX-License-Identifier: MIT
/** apps/core/test/notifications/reading-forms.test.ts — notifications: what a listing, a cursor, a count and a retention cap give for each stored form, and who can read or change which rows. */
import "../moteur-environnement";

import { createUser } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { pousserNotification } from "../../src/notifications/envoi";
import {
  clearAll,
  countUnread,
  createNotification,
  deleteNotification,
  listNotifications,
  markAllRead,
  markRead,
  markUnread,
  pruneRefNotifications,
} from "../../src/notifications/stockage";

describe("notifications store", () => {
  let t: BaseDeTest;
  let alice = 0;
  let bob = 0;

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    alice = await createUser(t.base, "alice", "mdp-alice-1");
    bob = await createUser(t.base, "bob", "mdp-bob-1");
  });
  afterAll(async () => {
    await t.fermer();
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(async () => {
    vi.useRealTimers();
    await clearAll(t.base, alice);
    await clearAll(t.base, bob);
  });

  it("a listing shows the columns in order, the references as stored and whole instants as floats", async () => {
    vi.setSystemTime(1_700_000_000_000);
    await createNotification(t.base, alice, "routine_ok", "t1", "b", "routine", 5);
    vi.setSystemTime(1_700_000_010_250);
    await createNotification(t.base, alice, "chat", "t2", "", "chat", "abc");
    await createNotification(t.base, alice, "chat", "t3", "", "chat", "7");
    await createNotification(t.base, alice, "info", "t4");
    const items = await listNotifications(t.base, alice, 10);
    expect(items.map((r) => r["title"])).toEqual(["t4", "t3", "t2", "t1"]);
    expect(items.map((r) => r["ref_id"])).toEqual([null, 7, "abc", 5]);
    expect(Object.keys(items[0] ?? {})).toEqual([
      "id",
      "kind",
      "title",
      "body",
      "ref_type",
      "ref_id",
      "read_at",
      "created_at",
    ]);
    // A whole instant is wrapped as a float (an object), a fractional one is a plain number.
    expect(items.map((r) => [typeof r["created_at"], Number(r["created_at"])])).toEqual([
      ["number", 1700000010.25],
      ["number", 1700000010.25],
      ["number", 1700000010.25],
      ["object", 1700000000],
    ]);
    expect(items.map((r) => r["read_at"])).toEqual([null, null, null, null]);
  });

  it("a cursor continues after the quoted notification; a missing or foreign one falls back to the ids below it", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) {
      vi.setSystemTime((1_700_000_000 + i) * 1000);
      ids.push(await createNotification(t.base, alice, "k", `n${i}`));
    }
    // The foreign notification falls between the caller's rows in time: only the owner filter of the cursor lookup keeps it from cutting the listing there.
    vi.setSystemTime(1_700_000_001_500);
    const theirs = await createNotification(t.base, bob, "k", "bob");
    const titles = async (before: number | null): Promise<unknown[]> =>
      (await listNotifications(t.base, alice, 10, before)).map((r) => r["title"]);
    expect(await titles(ids[2] as number)).toEqual(["n1", "n0"]);
    expect(await titles(0)).toEqual([]);
    expect(await titles(99_999)).toEqual(["n3", "n2", "n1", "n0"]);
    expect(await titles(theirs)).toEqual(["n3", "n2", "n1", "n0"]);
    expect((await listNotifications(t.base, alice, 2)).length).toBe(2);
  });

  it("the unread count, read marks and deletes only touch the owner's rows", async () => {
    const a = await createNotification(t.base, alice, "k", "a");
    const b = await createNotification(t.base, bob, "k", "b");
    expect(await countUnread(t.base, alice)).toBe(1);
    expect(await markRead(t.base, bob, a)).toBe(false);
    expect(await markRead(t.base, alice, a)).toBe(true);
    expect(await markRead(t.base, alice, a)).toBe(false);
    expect(await countUnread(t.base, alice)).toBe(0);
    expect(await markUnread(t.base, bob, a)).toBe(false);
    expect(await markUnread(t.base, alice, a)).toBe(true);
    expect(await deleteNotification(t.base, alice, b)).toBe(false);
    expect(await deleteNotification(t.base, bob, b)).toBe(true);
    expect(await markAllRead(t.base, alice)).toBe(1);
    expect(await clearAll(t.base, bob)).toBe(0);
  });

  it("a retention cap keeps the most recent of one source of one account only", async () => {
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime((1_700_000_000 + i) * 1000);
      await createNotification(t.base, alice, "r", `r${i}`, "", "routine", 5);
    }
    await createNotification(t.base, alice, "r", "other", "", "routine", 6);
    await createNotification(t.base, bob, "r", "bob", "", "routine", 5);
    expect(await pruneRefNotifications(t.base, alice, "routine", 5, 2)).toBe(1);
    expect(await pruneRefNotifications(t.base, alice, "routine", 5, 0)).toBe(0);
    expect(await pruneRefNotifications(t.base, alice, "routine", 5, -1)).toBe(0);
    expect((await listNotifications(t.base, alice, 10)).map((r) => r["title"])).toEqual([
      "other",
      "r2",
      "r1",
    ]);
    expect(await countUnread(t.base, bob)).toBe(1);
  });

  it("a live event carries the whole account number, the new unread count and the clipped body", async () => {
    const { installerPublicationNotifications } = await import("../../src/notifications/envoi");
    const seen: Record<string, unknown>[] = [];
    installerPublicationNotifications((m) => void seen.push(m));
    const id = await pousserNotification(t.base, alice, "k", "T", { body: "x".repeat(400), refId: 3 });
    installerPublicationNotifications(null);
    expect(seen[0]).toEqual({
      type: "notification",
      data: {
        user_id: alice,
        id,
        kind: "k",
        title: "T",
        body: "x".repeat(280),
        ref_type: "",
        ref_id: 3,
        unread: 1,
      },
    });
  });
});
