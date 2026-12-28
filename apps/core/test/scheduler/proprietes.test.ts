// SPDX-License-Identifier: MIT
/** apps/core/test/scheduler/proprietes.test.ts — scénarios aléatoires à graine fixée : invariants de `LLMQueue`. */
import { describe, expect, it } from "vitest";

import { rejouer } from "./scenario";
import type { Demande, Entrees, Etape, PolicyLimits } from "./scenario";

/** mulberry32 : suite pseudo-aléatoire reproductible. */
function aleatoire(graine: number): () => number {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Servers, requests, cancellations and capacities raised on the fly (never lowered: the cap stays an invariant). */
function scenario(graine: number): Entrees {
  const r = aleatoire(graine);
  const entier = (a: number, b: number): number => a + Math.floor(r() * (b - a + 1));
  const choix = <T>(xs: T[], defaut: T): T => xs[Math.floor(r() * xs.length)] ?? defaut;
  const serveurs: Record<string, PolicyLimits> = {};
  for (const s of ["A", "B"].slice(0, entier(1, 2))) serveurs[s] = { max_concurrency: entier(1, 3) };
  const etape = (): Etape => (r() < 0.6 ? { generer: entier(1, 6) } : { outil: entier(1, 5) });
  const demandes: Demande[] = Array.from({ length: entier(3, 14) }, (_, i) => ({
    id: `D${i}`,
    arrivee: entier(0, 60) / 2,
    serveur: choix(Object.keys(serveurs), "A"),
    modele: "m1",
    etapes: Array.from({ length: entier(1, 4) }, etape),
  }));
  const actions: NonNullable<Entrees["actions"]> = [];
  for (let k = entier(0, 3); k > 0; k -= 1)
    actions.push({
      a: entier(0, 80) / 2,
      annuler: choix(
        demandes.map((d) => d.id),
        "D0",
      ),
    });
  const courantes = structuredClone(serveurs);
  for (let [k, a] = [entier(0, 2), 0]; k > 0; k -= 1) {
    const s = choix(Object.keys(courantes), "A");
    const p = courantes[s];
    if (!p) continue;
    a += entier(1, 20);
    p.max_concurrency += 1;
    actions.push({ a, politique: { [s]: { ...p } } });
  }
  return { harnais: "ordonnanceur", serveurs, demandes, actions };
}

describe("propriétés de LLMQueue sur 400 scénarios aléatoires", () => {
  it("never more requests than slots, every request ends, every slot is free at the end", async () => {
    for (let graine = 1; graine <= 400; graine += 1) {
      const entrees = scenario(graine);
      const violations: string[] = [];
      const res = await rejouer(entrees, (tenus, t, politiques) => {
        for (const [s, p] of Object.entries(politiques))
          if ((tenus[s] ?? 0) > p.max_concurrency) violations.push(`t=${t} ${s}: too many slots`);
      });
      const contexte = `graine ${graine} : ${JSON.stringify(entrees)}`;
      expect(violations, contexte).toEqual([]);
      expect(res.finies.size, contexte).toBe(entrees.demandes.length);
      for (const [s, p] of Object.entries(res.politiques))
        expect(
          await Promise.all(Array.from({ length: p.max_concurrency }, () => res.file.acquire({ server: s }))),
          contexte,
        ).toHaveLength(p.max_concurrency);
    }
  });
});
