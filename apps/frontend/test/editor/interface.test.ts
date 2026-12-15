// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/interface.test.ts — éditeur du compte : selon le skin par défaut, classique sur demande ou si le skin n'a pas de feuille d'éditeur. */
import { t } from "../../src/platform/i18n";
import { describe, expect, it } from "vitest";

import {
  EDITOR_UI_CHOICES,
  EDITOR_UIS,
  displayedUi,
  readEditorUi,
} from "../../src/features/editor/interface";

const SHEET = "/static/css/skins/elpis/editeur.css";

describe("choix du compte", () => {
  it("selon le skin tant que le classique n'est pas demandé", () => {
    expect(readEditorUi(undefined)).toBe("skin");
    expect(readEditorUi({})).toBe("skin");
    expect(readEditorUi({ editor_ui: "modern" })).toBe("skin");
    expect(readEditorUi({ editor_ui: 3 })).toBe("skin");
    expect(readEditorUi({ editor_ui: "skin" })).toBe("skin");
  });

  it("classique seulement si le compte l'a choisi", () => {
    expect(readEditorUi({ editor_ui: "classic" })).toBe("classic");
  });

  it("le réglage propose les deux, selon le skin d'abord, classique toujours présent", () => {
    expect(EDITOR_UI_CHOICES.map((c) => c.value)).toEqual([...EDITOR_UIS]);
    expect(EDITOR_UI_CHOICES.map((c) => t(c.label))).toEqual(["Selon le skin", "Classique"]);
    for (const c of EDITOR_UI_CHOICES) expect(t(c.help).length).toBeGreaterThan(10);
  });
});

describe("interface affichée", () => {
  it("le style du skin par défaut, s'il a une feuille d'éditeur", () => {
    expect(displayedUi({}, SHEET)).toBe("skin");
    expect(displayedUi({ editor_ui: "skin" }, SHEET)).toBe("skin");
  });

  it("skin sans editeur.css : classique, quel que soit le choix", () => {
    expect(displayedUi({}, "")).toBe("classic");
    expect(displayedUi({ editor_ui: "skin" }, "")).toBe("classic");
  });

  it("classique choisi : classique, même si le skin a sa feuille", () => {
    expect(displayedUi({ editor_ui: "classic" }, SHEET)).toBe("classic");
  });
});
