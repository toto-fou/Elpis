// SPDX-License-Identifier: MIT
/** apps/core/test/web-preview/grants.test.ts — web preview: single-use tickets for one Elpis page, grants tied to the session, one per server, bounded per account. */
import { expect, it } from "vitest";

import { Grants } from "../../src/web-preview/grants";

const PAGE = "https://elpis.lan";
const target = (port = 3000, uid = 1, isLive = () => Promise.resolve(true)) => ({
  uid,
  port,
  origin: "https://elpis.lan:8444",
  embedder: PAGE,
  isLive,
});

it("a ticket serves once, within a minute, for the page it was made for", () => {
  const g = new Grants();
  const t = g.ticket(target(), 0);
  for (const other of ["", "null", "https://elpis.lan:8444"]) expect(g.exchange(t, "", other, 1)).toBeNull();
  expect(g.exchange(t, "", PAGE, 1)).not.toBeNull();
  expect(g.exchange(t, "", PAGE, 2)).toBeNull();
  expect(g.exchange(g.ticket(target(), 0), "", PAGE, 60_001)).toBeNull();
  expect(g.exchange("unknown", "", PAGE)).toBeNull();
});

it("tickets of one account never push out those of another", () => {
  const g = new Grants();
  const other = g.ticket(target(3000, 2));
  const mine = Array.from({ length: 50 }, () => g.ticket(target()));
  expect(g.exchange(other, "", PAGE)).not.toBeNull();
  expect(mine.filter((t) => g.exchange(t, "", PAGE) !== null)).toHaveLength(20);
});

it("same server: the grant is renewed, what it left open stays; another server: a new one", () => {
  const g = new Grants();
  const first = g.exchange(g.ticket(target()), "", PAGE)!.id;
  let cut = 0;
  g.get(first)!.onEnd(() => cut++);
  expect([g.exchange(g.ticket(target()), first, PAGE)!.id, cut]).toEqual([first, 0]);
  expect(g.exchange(g.ticket(target(4000)), first, PAGE)!.id).not.toBe(first);
  expect([g.get(first), cut]).toEqual([undefined, 1]);
});

it("changing server again and again in one browser leaves the others alone", () => {
  const g = new Grants();
  const other = g.exchange(g.ticket(target()), "", PAGE)!.id;
  let held = "";
  for (let i = 0; i < 20; i++) held = g.exchange(g.ticket(target(4000 + i)), held, PAGE)!.id;
  expect([other, held].every((id) => g.get(id) !== undefined)).toBe(true);
});

it("the answer about a former session does not end a renewed grant", async () => {
  const g = new Grants();
  let answer = (_live: boolean): void => undefined;
  const late = target(3000, 1, () => new Promise<boolean>((done) => (answer = done)));
  const { id } = g.exchange(g.ticket(late), "", PAGE)!;
  const checked = g.get(id)!.isValid();
  g.exchange(g.ticket(target()), id, PAGE);
  answer(false);
  expect(await checked).toBe(true);
});

it("session that cannot be read: open connections are cut, the grant is kept", async () => {
  const g = new Grants();
  const { id } = g.exchange(
    g.ticket(target(3000, 1, () => Promise.reject(new Error("database")))),
    "",
    PAGE,
  )!;
  await expect(g.sweep()).resolves.toBeUndefined();
  let cut = 0;
  g.get(id)!.onEnd(() => cut++);
  await expect(g.sweep()).rejects.toThrow("database");
  expect([cut, g.get(id) !== undefined]).toEqual([1, true]);
});

it("tells when the browser may keep the data of someone else, even after the grant is gone", () => {
  const g = new Grants();
  const { id } = g.exchange(g.ticket(target()), "", PAGE)!;
  g.end(id);
  const seenBy = (uid: number, held: string) =>
    g.exchange(g.ticket(target(3000, uid)), held, PAGE)!.otherAccount;
  expect([seenBy(1, id), seenBy(2, id), seenBy(1, "")]).toEqual([false, true, true]);
});

it("a closed session ends the grant and cuts what it left open, or opens too late", async () => {
  let live = true;
  const g = new Grants();
  const { id } = g.exchange(
    g.ticket(
      target(3000, 1, () => Promise.resolve(live)),
      0,
    ),
    "",
    PAGE,
    0,
  )!;
  const grant = g.get(id)!;
  let cut = 0;
  grant.onEnd(() => cut++);
  await g.sweep(20_000);
  expect([g.get(id) !== undefined, cut]).toEqual([true, 0]);
  live = false;
  await g.sweep(25_000);
  expect(g.get(id)).toBeDefined();
  await g.sweep(40_000);
  expect([g.get(id), cut]).toEqual([undefined, 1]);
  grant.onEnd(() => cut++);
  expect(cut).toBe(2);
});

it("ten grants per account at most, the oldest ended first", () => {
  const g = new Grants();
  const ids = Array.from({ length: 12 }, (_, i) => g.exchange(g.ticket(target(3000 + i)), "", PAGE)!.id);
  expect(ids.map((id) => g.get(id) !== undefined)).toEqual([false, false, ...Array<boolean>(10).fill(true)]);
});
