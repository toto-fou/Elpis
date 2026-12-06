// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/liste-serveur.test.ts — liste des menus du composeur : une lecture en échec ne la laisse pas inconnue (pas de squelette sans fin), garde l'ancienne liste ; un premier échec est relu au prochain appel. */
import { describe, expect, it, vi } from "vitest";

import { COMPTE_B, sessionDeTest } from "../../aides";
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

  it("a session change drops the list and its cache: the next account's load sends a request", async () => {
    const session = sessionDeTest();
    const reads: string[] = [];
    const l = listeServeur<string>(
      "account:changed",
      async () => {
        const name = session.compte?.username ?? "";
        reads.push(name);
        return [name + "-item"];
      },
      undefined,
      session,
    );
    expect(await l.charger()).toEqual(["alice-item"]);
    session.fermer("deconnexion");
    expect(l.items.value).toBeNull();
    session.ouvrir(COMPTE_B);
    expect(await l.charger()).toEqual(["bob-item"]);
    expect(reads).toEqual(["alice", "bob"]);
  });

  it("an answer that lands after a session change is neither stored nor returned", async () => {
    const session = sessionDeTest();
    const pending: ((list: string[] | null) => void)[] = [];
    const l = listeServeur<string>(
      "late:changed",
      () => new Promise<string[] | null>((resolve) => pending.push(resolve)),
      undefined,
      session,
    );
    const first = l.charger();
    session.fermer("deconnexion");
    session.ouvrir(COMPTE_B);
    const second = l.charger();
    expect(pending).toHaveLength(2);
    pending[0]?.(["alice-item"]);
    pending[1]?.(["bob-item"]);
    expect(await first).not.toContain("alice-item");
    expect(await second).toEqual(["bob-item"]);
    expect(l.items.value).toEqual(["bob-item"]);
  });
});
