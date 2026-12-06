// SPDX-License-Identifier: MIT
/** apps/core/test/scheduler/etat.test.ts — the chat's model state from the recorded queue widget states. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { construireEtat, DEFAULT_ESTIMATE_MS } from "../../src/llm/scheduler/etat";

type EntreeStatut = {
  model: string;
  excl_model: string | null;
  excl_count: number;
  statuts: [string, string][] | null;
  charge_connu: string | null;
  actifs: number;
  en_attente: number;
  plein: boolean;
  durees: number[];
  chargement_ms: number | null;
};
type Vecteurs = {
  defaut_ms: number;
  statuts: { entree: EntreeStatut; sortie: Record<string, unknown> }[];
};

const vecteurs = JSON.parse(
  readFileSync(new URL("../vecteurs/ordonnanceur_etat.json", import.meta.url), "utf-8"),
) as Vecteurs;
/** Retired rows: a held model, active or waiting requests, a full pool or a load estimate are inputs of the LLM queue's widget, gone with the queue. */
const chatRows = vecteurs.statuts.filter(
  ({ entree: e }) =>
    e.excl_model === null &&
    e.excl_count === 0 &&
    e.actifs === 0 &&
    e.en_attente === 0 &&
    !e.plein &&
    e.chargement_ms === null,
);

describe("état du widget (enregistrement)", () => {
  it("load estimate and the recorded rows the chat can produce", () => {
    expect(DEFAULT_ESTIMATE_MS).toBe(vecteurs.defaut_ms);
    expect(chatRows.length).toBe(14);
  });

  for (const [i, { entree: e, sortie }] of chatRows.entries()) {
    it(`${i} ${e.model} inventory=${JSON.stringify(e.statuts)} loaded=${String(e.charge_connu)}`, () => {
      const etat = construireEtat({
        model: e.model,
        statuts: e.statuts ? new Map(e.statuts) : null,
        chargeConnu: e.charge_connu,
      });
      expect(etat).toEqual(sortie);
    });
  }
});
