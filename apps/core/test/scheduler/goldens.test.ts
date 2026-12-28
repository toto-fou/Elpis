// SPDX-License-Identifier: MIT
/** apps/core/test/scheduler/goldens.test.ts — rejoue les goldens `ordonnanceur_*.json` (v9 §7 bis) sur `LLMQueue`. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { rejouer } from "./scenario";
import type { Entrees, Sorties } from "./scenario";

const DOSSIER = new URL("../../../../tests/goldens/", import.meta.url);
const fichiers = readdirSync(DOSSIER)
  .filter((f) => /^ordonnanceur_.+\.json$/.test(f))
  .sort();

describe("goldens de l'ordonnanceur (v9 §7 bis), rejoués sur LLMQueue", () => {
  it("the four scenarios of a slot queue are present", () => expect(fichiers).toHaveLength(4));

  for (const fichier of fichiers) {
    it(`${fichier} : mêmes événements aux mêmes instants, mêmes instantanés`, async () => {
      const golden = JSON.parse(readFileSync(new URL(fichier, DOSSIER), "utf-8")) as Sorties & {
        entrees: Entrees;
      };
      const obtenu = await rejouer(golden.entrees);
      expect(obtenu.ordre).toEqual(golden.ordre);
      expect(obtenu.instantanes).toEqual(golden.instantanes);
    });
  }
});
