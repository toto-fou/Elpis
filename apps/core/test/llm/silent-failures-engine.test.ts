// SPDX-License-Identifier: MIT
/** apps/core/test/llm/silent-failures-engine.test.ts — non-JSON replies keep their text result; an unresolvable engine refuses the turn instead of using the built-in one. */
import { DOSSIER_MOTEUR } from "./environnement-fournisseurs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FauxServeur } from "./faux-serveur";
import { moteurFrais, urlLlama } from "./moteur-frais";
import type { Moteur } from "./moteur-frais";

void DOSSIER_MOTEUR;

let m: Moteur;
let s: FauxServeur;

beforeAll(async () => {
  s = await FauxServeur.demarrer();
  m = await moteurFrais(urlLlama(s.url));
});

afterAll(async () => {
  await m.fermer();
  await s.arreter();
});

const PROFOND = "[".repeat(200_000);

describe("non-JSON replies", () => {
  it("GET: a body too deep for the JSON reader is returned as _raw", async () => {
    s.texte("GET /props", PROFOND);
    expect(await m.http.llamaGet("/props")).toEqual({ _raw: PROFOND.slice(0, 2000) });
  });

  it("POST: a deep JSON body and an HTML 502 both keep { _status, text }", async () => {
    s.texte("POST /x", PROFOND);
    expect(await m.http.llamaPost("/x", {})).toEqual({ _status: 200, text: PROFOND.slice(0, 300) });
    s.texte("POST /x", "<html>Bad Gateway</html>", 502);
    expect(await m.http.llamaPost("/x", {})).toEqual({ _status: 502, text: "<html>Bad Gateway</html>" });
  });
});

describe("engine resolution failure", () => {
  it("refuses the turn instead of falling back to the built-in engine", () => {
    const cible = new m.cible.LlmTarget({ isDefault: false, baseUrl: "http://x", connectorId: 3 });
    Object.defineProperty(cible, "apiKey", {
      get() {
        throw new Error("vault down");
      },
    });
    expect(() => m.cible.useLlmTarget(cible, () => m.moteurs.currentEngine())).toThrow(
      m.cible.EngineUnavailable,
    );
  });
});
