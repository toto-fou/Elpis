// SPDX-License-Identifier: MIT
/** apps/core/test/web-preview/views.test.ts — open previews: an id nobody can guess, for one session only, ended with it, bounded per account. */
import { expect, it, vi } from "vitest";

import { Views } from "../../src/web-preview/views";

const target = (uid = 1, port = 3000, session = `s${uid}`, isLive = () => Promise.resolve(true)) => ({
  uid,
  session,
  port,
  language: "en",
  frontEnd: new Set<string>(),
  isLive,
});

it("another account, another session of the same account, an unknown id: the same nothing", async () => {
  const views = new Views();
  const id = views.open(target());
  expect(id).toMatch(/^[\w-]{43}$/u);
  expect(views.open(target())).not.toBe(id);
  expect(await views.find(id, { uid: 1, session: "s1" })).not.toBeNull();
  // The isolated page has no session to show.
  expect(await views.find(id, null)).not.toBeNull();
  expect(await views.find(id, { uid: 2, session: "s2" })).toBeNull();
  expect(await views.find(id, { uid: 1, session: "s2" })).toBeNull();
  expect(await views.find("x".repeat(43), null)).toBeNull();
  // Being turned away does not end the view of its owner.
  expect(await views.find(id, null)).not.toBeNull();
});

it("a closed session ends its views, their cookies and what they left open", async () => {
  let isLive = true;
  const views = new Views();
  const open = () => views.open(target(1, 3000, "s1", () => Promise.resolve(isLive)));
  const id = open();
  const view = (await views.find(id, null))!;
  view.cookies.set("sid=1", "/");
  let cut = 0;
  view.onEnd(() => cut++);
  await views.sweep(Date.now() + 20_000);
  expect([await views.find(id, null), cut]).toEqual([view, 0]);
  isLive = false;
  await views.sweep(Date.now() + 40_000);
  expect([await views.find(id, null), cut]).toEqual([null, 1]);
  // Something that opened just as it ended is cut at once.
  view.onEnd(() => cut++);
  expect(cut).toBe(2);
  // Nothing is left of the cookies.
  isLive = true;
  expect((await views.find(open(), null))!.cookies.get("/")).toBe("");
});

it("cookies: found again in the same session, never in another one nor on another port", async () => {
  const views = new Views();
  const cookiesOf = async (t: ReturnType<typeof target>) => (await views.find(views.open(t), null))!.cookies;
  (await cookiesOf(target())).set("sid=1", "/");
  expect((await cookiesOf(target())).get("/")).toBe("sid=1");
  for (const other of [target(1, 3000, "s1bis"), target(2), target(1, 4000)])
    expect((await cookiesOf(other)).get("/")).toBe("");
});

it("session that cannot be read: open connections are cut, the view is kept", async () => {
  const views = new Views();
  const id = views.open(target(1, 3000, "s1", () => Promise.reject(new Error("database"))));
  const view = (await views.find(id, null))!;
  let cut = 0;
  view.onEnd(() => cut++);
  await expect(views.sweep(Date.now() + 20_000)).rejects.toThrow("database");
  expect([cut, await views.find(id, null)]).toEqual([1, view]);
});

it("only its session keeps a view: an id copied elsewhere does not, even with something left open", async () => {
  vi.useFakeTimers();
  const views = new Views();
  const [copied, asked] = [views.open(target()), views.open(target())];
  let cut = 0;
  (await views.find(copied, null))!.onEnd(() => cut++);
  for (let minutes = 0; minutes < 11; minutes++) {
    vi.advanceTimersByTime(60_000);
    await views.find(copied, null);
    await views.find(asked, { uid: 1, session: "s1" });
    await views.sweep();
  }
  expect([await views.find(copied, null), cut, (await views.find(asked, null)) !== null]).toEqual([
    null,
    1,
    true,
  ]);
  vi.useRealTimers();
});

it("sixteen views per account, the ones it used last; the other accounts are left alone", async () => {
  const views = new Views();
  const other = views.open(target(2));
  const mine = Array.from({ length: 16 }, (_, i) => views.open(target(1, 3000 + i), i));
  await views.find(mine[0]!, { uid: 1, session: "s1" });
  mine.push(views.open(target(1, 5000)));
  const kept = await Promise.all(mine.map(async (id) => (await views.find(id, null)) !== null));
  expect([kept.filter(Boolean).length, kept[0], kept[1], kept[16]]).toEqual([16, true, false, true]);
  expect(await views.find(other, null)).not.toBeNull();
});
