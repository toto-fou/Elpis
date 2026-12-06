// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/liste-serveur.test.ts — liste des menus du composeur : une lecture en échec ne la laisse pas inconnue (pas de squelette sans fin), garde l'ancienne liste ; un premier échec est relu au prochain appel. */
import { describe, expect, it, vi } from "vitest";

import { sessionDeTest } from "../../aides";
import { listeServeur } from "../../../src/features/chat/composer/liste-serveur";

describe("listeServeur", () => {
  it("lecture en échec : liste vide si inconnue (relue au prochain appel), ancienne liste gardée sinon", async () => {
    const reponses: (string[] | null | Error)[] = [null, ["a"], new Error("réseau"), ["b"]];
    let lectures = 0;
    const l = listeServeur<string>("essai:changed", async () => {
      const r = reponses[lectures++];
      if (r instanceof Error) throw r;
      return r ?? null;
    });
    expect(l.items.value).toBeNull();
    await l.charger();
    expect(l.items.value).toEqual([]);
    await l.charger();
    expect(l.items.value).toEqual(["a"]);
    await l.charger(true);
    expect(l.items.value).toEqual(["a"]);
    await l.charger(true);
    expect([l.items.value, lectures]).toEqual([["b"], 4]);
  });

  it("reports a failing read once, until a read succeeds again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const reponses: (string[] | null | Error)[] = [null, new Error("network"), ["a"], null];
    let reads = 0;
    let reports = 0;
    const l = listeServeur<string>(
      "report:changed",
      async () => {
        const r = reponses[reads++];
        if (r instanceof Error) throw r;
        return r ?? null;
      },
      () => reports++,
    );
    await l.charger(true);
    await l.charger(true);
    expect(reports).toBe(1);
    await l.charger(true);
    await l.charger(true);
    expect(reports).toBe(2);
  });

  it("does not report a failing read once the user is gone", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const session = sessionDeTest();
    let reports = 0;
    const l = listeServeur<string>(
      "session:changed",
      async () => {
        session.fermer("expiration");
        return null;
      },
      () => reports++,
      session,
    );
    await l.charger(true);
    expect(reports).toBe(0);
  });
});
