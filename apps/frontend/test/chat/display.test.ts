// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/display.test.ts — libellés des mentions du tour (chargement du modèle). */
import { describe, expect, it } from "vitest";

import { modelLoadingLabel } from "../../src/features/chat/display";

describe("mentions du tour", () => {
  it("chargement du modèle : étape, rang et pourcentage borné", () => {
    expect(modelLoadingLabel(null)).toBe("");
    expect(modelLoadingLabel({ model: "m" })).toBe("Chargement du modèle…");
    expect(modelLoadingLabel({ stage: "download", pct: 35, stages: ["download"] })).toBe(
      "Téléchargement du modèle · 35 %",
    );
    expect(
      modelLoadingLabel({ stage: "mmproj_model", pct: 61.6, stages: ["text_model", "mmproj_model"] }),
    ).toBe("Chargement du module vision (2/2) · 62 %");
    expect(modelLoadingLabel({ stage: "autre", pct: 140 })).toBe("Chargement du modèle · 100 %");
  });
});
