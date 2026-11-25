// SPDX-License-Identifier: MIT
/** apps/toolhost/test/cycle.test.ts — cycle de vie de l'hôte : ordre, échec toléré, arrière-plan, arrêt borné. */
import { describe, expect, it } from "vitest";

import { CycleDeVie, DELAI_ARRET_MS } from "../src/cycle";
import { journalMuet } from "./aides";

describe("CycleDeVie de l'hôte", () => {
  it("ordre, échec toléré, arrière-plan, arrêt", async () => {
    const ordre: string[] = [];
    const cycle = new CycleDeVie(journalMuet);
    cycle.auDemarrage("a", () => ordre.push("a"));
    cycle.auDemarrage("echec", () => {
      throw new Error("x");
    });
    cycle.auDemarrage("fond", async () => ordre.push("fond"), { arrierePlan: true });
    cycle.auDemarrage("b", () => ordre.push("b"));
    cycle.alArret("z1", () => ordre.push("z1"));
    cycle.alArret("echec", () => {
      throw new Error("y");
    });
    cycle.alArret("z2", () => ordre.push("z2"));
    await cycle.demarrer();
    expect(cycle.arretEnCours).toBe(false);
    await cycle.executerArrets();
    expect(cycle.signalArret.aborted).toBe(true);
    expect(ordre).toEqual(["a", "b", "fond", "z1", "z2"]);
    expect(DELAI_ARRET_MS).toBe(15_000);
  });

  it("une tâche de fond bloquée et une action d'arrêt bloquée sont abandonnées", async () => {
    const cycle = new CycleDeVie(journalMuet);
    const apres: string[] = [];
    cycle.suivre("bloquee", new Promise(() => {}));
    cycle.alArret("bloquee", () => new Promise(() => {}));
    cycle.alArret("suite", () => apres.push("suite"));
    await cycle.executerArrets(30, 30);
    expect(apres).toEqual(["suite"]);
  });
});
