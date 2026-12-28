// SPDX-License-Identifier: MIT
/** apps/core/test/scheduler/file.test.ts — `LLMQueue`: slots beyond the capacity, Stop during the wait, capacity changed on the fly, servers apart. */
import { getEventListeners } from "node:events";
import { describe, expect, it } from "vitest";

import { LLMQueueAborted } from "../../src/llm/scheduler/file";
import type { LLMQueue } from "../../src/llm/scheduler/file";
import { fileDeTest, suivre, vider } from "./aides";

const prendre = (q: LLMQueue, signal?: AbortSignal) => q.acquire({ server: "A", signal });

describe("1. saturation des créneaux", () => {
  it("beyond the capacity the request waits here and takes the first slot given back", async () => {
    const { q } = fileDeTest({ A: 2 });
    const [a, b] = [await prendre(q), await prendre(q)];
    const c = suivre(prendre(q));
    await vider();
    expect(c.etat).toBe("attente");
    a.release();
    await vider();
    expect(c.etat).toBe("tenue");
    b.release();
    c.valeur?.release();
    expect(await Promise.all([prendre(q), prendre(q)])).toHaveLength(2);
  });

  it("a request alone takes every free slot; the fifth waits", async () => {
    const { q } = fileDeTest({ A: 4 });
    const tenus = await Promise.all([1, 2, 3, 4].map(() => prendre(q)));
    const cinquieme = suivre(prendre(q));
    await vider();
    expect(cinquieme.etat).toBe("attente");
    tenus[0]?.release();
    await vider();
    expect(cinquieme.etat).toBe("tenue");
  });

  it("release is idempotent: a second release frees no other slot", async () => {
    const { q } = fileDeTest({ A: 2 });
    const slot = await prendre(q);
    await prendre(q);
    slot.release();
    slot.release();
    const [next, after] = [suivre(prendre(q)), suivre(prendre(q))];
    await vider();
    expect([next.etat, after.etat]).toEqual(["tenue", "attente"]);
  });
});

describe("7. annulation pendant l'attente", () => {
  it("the request leaves the queue without a slot nor a listener; the next one is served", async () => {
    const { q } = fileDeTest();
    const tenu = await prendre(q);
    const stop = new AbortController();
    const abandonnee = suivre(prendre(q, stop.signal));
    const suivante = suivre(prendre(q));
    await vider();
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(1);
    stop.abort(new Error("Stop"));
    await vider();
    expect(abandonnee.etat).toBe("rejetee");
    expect(abandonnee.erreur).toBeInstanceOf(LLMQueueAborted);
    expect((abandonnee.erreur as Error).cause).toEqual(new Error("Stop"));
    expect(suivante.etat).toBe("attente");
    tenu.release();
    await vider();
    expect(suivante.etat).toBe("tenue");
  });

  it("the abort listener is removed at admission and at release", async () => {
    const { q } = fileDeTest();
    const held = await prendre(q);
    const stop = new AbortController();
    const waiting = suivre(prendre(q, stop.signal));
    await vider();
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(1);
    held.release();
    await vider();
    expect([waiting.etat, getEventListeners(stop.signal, "abort").length]).toEqual(["tenue", 0]);
    waiting.valeur?.release();
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(0);
  });

  it("a signal already raised is refused without waiting, and takes no slot", async () => {
    const { q } = fileDeTest();
    await expect(prendre(q, AbortSignal.abort())).rejects.toBeInstanceOf(LLMQueueAborted);
    expect(await prendre(q)).toHaveProperty("release");
  });
});

describe("8. capacité changée à chaud", () => {
  it("a raised capacity serves the waiting requests at once, in their order", async () => {
    const { q } = fileDeTest();
    await prendre(q);
    const ordre: string[] = [];
    const attentes = ["b", "c", "d"].map((n) => prendre(q).then((s) => (ordre.push(n), s)));
    await vider();
    q.setCapacity("A", 3);
    await vider();
    expect(ordre).toEqual(["b", "c"]);
    (await attentes[0])?.release();
    await vider();
    expect(ordre).toEqual(["b", "c", "d"]);
  });

  it("a lowered capacity lets the running ones finish; the next ones respect it", async () => {
    const { q } = fileDeTest({ A: 3 });
    const tenus = await Promise.all([1, 2, 3].map(() => prendre(q)));
    q.setCapacity("A", 1);
    const suivante = suivre(prendre(q));
    tenus[0]?.release();
    tenus[1]?.release();
    await vider();
    expect(suivante.etat).toBe("attente");
    tenus[2]?.release();
    await vider();
    expect(suivante.etat).toBe("tenue");
  });

  it("an unusable capacity is 1, a fractional one keeps its integer part", async () => {
    for (const [capacity, admitted] of [
      [Number.NaN, 1],
      [0, 1],
      [-2, 1],
      [2.7, 2],
    ] as const) {
      const { q } = fileDeTest({ A: capacity });
      const demandes = [1, 2, 3].map(() => suivre(prendre(q)));
      await vider();
      expect(demandes.filter((d) => d.etat === "tenue")).toHaveLength(admitted);
    }
  });
});

describe("9. deux serveurs indépendants", () => {
  it("saturation stays per server", async () => {
    const { q } = fileDeTest();
    await prendre(q);
    const onA = suivre(prendre(q));
    const onB = suivre(q.acquire({ server: "B" }));
    await vider();
    expect([onA.etat, onB.etat]).toEqual(["attente", "tenue"]);
    onB.valeur?.release();
  });
});
