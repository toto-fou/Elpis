// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/affichage.test.ts — libellés des mentions du tour (chargement du modèle). */
import { describe, expect, it } from "vitest";

import { libelleChargementModele } from "../../src/features/chat/affichage";

describe("mentions du tour", () => {
  it("chargement du modèle : étape, rang et pourcentage borné", () => {
    expect(libelleChargementModele(null)).toBe("");
    expect(libelleChargementModele({ model: "m" })).toBe("Chargement du modèle…");
    expect(libelleChargementModele({ stage: "download", pct: 35, stages: ["download"] })).toBe(
      "Téléchargement du modèle · 35 %",
    );
    expect(
      libelleChargementModele({ stage: "mmproj_model", pct: 61.6, stages: ["text_model", "mmproj_model"] }),
    ).toBe("Chargement du module vision (2/2) · 62 %");
    expect(libelleChargementModele({ stage: "autre", pct: 140 })).toBe("Chargement du modèle · 100 %");
  });
});
