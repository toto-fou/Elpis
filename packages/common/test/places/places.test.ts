// SPDX-License-Identifier: MIT
/** packages/common/test/places/places.test.ts — `Places`: places beyond the number, bounded and stopped waits, number changed on the fly, low priority, work one at a time per key. */
import { getEventListeners } from "node:events";
import { describe, expect, it } from "vitest";

import { DelaiDepasse, inTurn, Places } from "../../src";
import { suivre, vider } from "./aides";

describe("places all taken", () => {
  it("beyond the number the request waits and takes the first place given back", async () => {
    const q = new Places(2);
    const [a, b] = [await q.take(), await q.take()];
    const c = suivre(q.take());
    await vider();
    expect([c.etat, q.inUse, q.waited]).toEqual(["attente", 2, 1]);
    a();
    await vider();
    expect([c.etat, q.inUse, q.waited]).toEqual(["tenue", 2, 0]);
    b();
    c.valeur?.();
    expect(q.idle).toBe(true);
  });

  it("in the order of arrival: nobody passes between a place given back and the next request", async () => {
    const q = new Places();
    const order: number[] = [];
    const first = await q.take();
    const waits = [1, 2, 3].map((i) => q.take().then((leave) => (order.push(i), leave)));
    first();
    const late = q.take().then((leave) => (order.push(4), leave));
    for (const w of [...waits, late]) (await w)();
    expect(order).toEqual([1, 2, 3, 4]);
    expect(q.idle).toBe(true);
  });

  it("giving a place back twice frees no other place", async () => {
    const q = new Places(2);
    const leave = await q.take();
    await q.take();
    leave();
    leave();
    const [next, after] = [suivre(q.take()), suivre(q.take())];
    await vider();
    expect([next.etat, after.etat]).toEqual(["tenue", "attente"]);
  });

  it("low requests go after every other one that waits", async () => {
    const q = new Places();
    const order: string[] = [];
    const first = await q.take();
    const waits = (
      [
        ["low 1", true],
        ["a", false],
        ["low 2", true],
        ["b", undefined],
      ] as const
    ).map(([name, low]) => q.take({ low }).then((leave) => (order.push(name), leave())));
    first();
    await Promise.all(waits);
    expect(order).toEqual(["a", "b", "low 1", "low 2"]);
  });

  it("`run` gives the place back whatever the work does", async () => {
    const q = new Places();
    await expect(q.run(() => Promise.reject(new Error("failed")))).rejects.toThrow("failed");
    expect(await q.run(() => 7)).toBe(7);
    expect(q.idle).toBe(true);
  });
});

describe("a wait that ends without a place", () => {
  it("Stop: out of the queue with the reason of the signal, no listener left; the next one is served", async () => {
    const q = new Places();
    const held = await q.take();
    const stop = new AbortController();
    const given = suivre(q.take({ signal: stop.signal }));
    const next = suivre(q.take());
    await vider();
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(1);
    stop.abort("Stop");
    await vider();
    expect([given.etat, given.erreur, next.etat, q.waited]).toEqual(["rejetee", "Stop", "attente", 1]);
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(0);
    held();
    await vider();
    expect(next.etat).toBe("tenue");
  });

  it("a place given: neither listener nor timer left; a later Stop changes nothing", async () => {
    const q = new Places();
    const held = await q.take();
    const stop = new AbortController();
    const waiting = suivre(q.take({ signal: stop.signal, ms: 5 }));
    held();
    await vider();
    expect([waiting.etat, getEventListeners(stop.signal, "abort").length]).toEqual(["tenue", 0]);
    stop.abort();
    await new Promise((r) => setTimeout(r, 15));
    expect([waiting.etat, q.inUse]).toEqual(["tenue", 1]);
  });

  it("a signal already raised is refused, even with a free place", async () => {
    const q = new Places();
    await expect(q.take({ signal: AbortSignal.abort("stop") })).rejects.toBe("stop");
    await expect(q.run(() => 1, { signal: AbortSignal.abort("stop") })).rejects.toBe("stop");
    expect(q.idle).toBe(true);
  });

  it("too long: `DelaiDepasse` (TimeoutError, empty message), and the request leaves the queue", async () => {
    const q = new Places();
    const held = await q.take({ ms: 0 });
    const e = await q.take({ ms: 10 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DelaiDepasse);
    expect(e).toMatchObject({ name: "TimeoutError", message: "" });
    expect(q.waited).toBe(0);
    held();
    expect(q.idle).toBe(true);
  });

  it("a delay beyond what setTimeout accepts is a long wait, not an immediate end", async () => {
    const q = new Places();
    const held = await q.take();
    const waiting = suivre(q.take({ ms: 3e12 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(waiting.etat).toBe("attente");
    held();
    await vider();
    expect(waiting.etat).toBe("tenue");
  });
});

describe("number changed on the fly", () => {
  it("raised: serves those waiting at once, in their order", async () => {
    const q = new Places();
    await q.take();
    const order: string[] = [];
    const waits = ["b", "c", "d"].map((n) => q.take().then((leave) => (order.push(n), leave)));
    await vider();
    q.resize(3);
    await vider();
    expect(order).toEqual(["b", "c"]);
    (await waits[0])?.();
    await vider();
    expect(order).toEqual(["b", "c", "d"]);
  });

  it("lowered: the held places end, the next requests respect the new number", async () => {
    const q = new Places(3);
    const held = await Promise.all([1, 2, 3].map(() => q.take()));
    q.resize(1);
    const next = suivre(q.take());
    held[0]?.();
    held[1]?.();
    await vider();
    expect(next.etat).toBe("attente");
    held[2]?.();
    await vider();
    expect(next.etat).toBe("tenue");
  });
});

describe("work one at a time per key", () => {
  it("same key: one after the other; other key: at once; keys nobody uses are forgotten", async () => {
    const turns = new Map<string, Places>();
    const events: string[] = [];
    const work = (name: string) => async () => {
      events.push(`${name} starts`);
      await vider();
      events.push(`${name} ends`);
      return name;
    };
    const all = [inTurn(turns, "k", work("a")), inTurn(turns, "k", work("b")), inTurn(turns, "z", work("c"))];
    expect(await Promise.all(all)).toEqual(["a", "b", "c"]);
    expect(events.slice(0, 2)).toEqual(["a starts", "c starts"]);
    expect(events.filter((e) => !e.startsWith("c"))).toEqual(["a starts", "a ends", "b starts", "b ends"]);
    expect(turns.size).toBe(0);
  });

  it("a key asked again while a stopped waiter leaves stays held by the new work", async () => {
    const turns = new Map<string, Places>();
    const stop = new AbortController();
    const ends: (() => void)[] = [];
    let running = 0;
    let most = 0;
    const work = (signal?: AbortSignal) => (): Promise<void> =>
      new Promise((ok, ko) => {
        most = Math.max(most, ++running);
        const end = (settle: () => void) => () => (running--, settle());
        signal?.addEventListener(
          "abort",
          end(() => ko(new Error("stopped"))),
          { once: true },
        );
        ends.push(end(ok));
      });
    const ask = (signal?: AbortSignal) => inTurn(turns, "k", work(signal), { signal });
    const again = ask(stop.signal).catch(() => ask());
    await vider();
    const waiter = suivre(ask(stop.signal));
    await vider();
    stop.abort("Stop");
    await vider();
    expect(waiter.erreur).toBe("Stop");
    const later = ask();
    await vider();
    expect([running, most]).toEqual([1, 1]);
    ends[1]?.();
    await again;
    await vider();
    ends[2]?.();
    await later;
    expect([most, turns.size]).toEqual([1, 0]);
  });

  it("a failure passes the turn; the last waiter stopped does not free the key held by another", async () => {
    const turns = new Map<number, Places>();
    let end = (): void => undefined;
    const first = inTurn(turns, 1, () => new Promise<void>((ok) => (end = ok)));
    const stop = new AbortController();
    const stopped = suivre(inTurn(turns, 1, () => Promise.resolve(), { signal: stop.signal }));
    await vider();
    stop.abort("Stop");
    await vider();
    expect(stopped.erreur).toBe("Stop");
    const third = suivre(inTurn(turns, 1, () => Promise.reject(new Error("failed"))));
    await vider();
    expect(third.etat).toBe("attente");
    end();
    await first;
    await vider();
    expect((third.erreur as Error).message).toBe("failed");
    expect(turns.size).toBe(0);
  });
});
