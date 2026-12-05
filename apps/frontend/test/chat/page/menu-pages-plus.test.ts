// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/menu-pages-plus.test.ts — sous-menu « Plus » du volet latéral : pages selon les droits, page active, position à droite du volet. */
import { describe, expect, it } from "vitest";

import { pagePlusActive, pagesPlus, positionPlus } from "../../../src/features/chat/page/menu-pages-plus";

describe("sous-menu « Plus »", () => {
  it("Library with images, Agents with sub-agents, Studio always, in this order", () => {
    const views = (images: boolean, agents = false) => pagesPlus({ images, agents }).map((p) => p.vue);
    expect(views(true, true)).toEqual(["bibliotheque", "studio", "agents"]);
    expect(views(true)).toEqual(["bibliotheque", "studio"]);
    expect(views(false, true)).toEqual(["studio", "agents"]);
    expect(views(false)).toEqual(["studio"]);
  });

  it("page active : seulement une page visible du sous-menu", () => {
    const toutes = pagesPlus({ images: true, agents: true });
    expect(pagePlusActive("bibliotheque", toutes)?.libelle).toBe("Bibliothèque");
    expect(pagePlusActive("agents", toutes)?.icone).toBe("ph-robot");
    expect(pagePlusActive("routines", toutes)).toBeNull();
    expect(pagePlusActive("chat", toutes)).toBeNull();
    expect(pagePlusActive("agents", pagesPlus({ images: true, agents: false }))).toBeNull();
  });

  it("à droite du volet, aligné sur le déclencheur, jamais hors de la fenêtre", () => {
    expect(positionPlus(300, 260, 110, 900)).toEqual({ left: 266, top: 295 });
    expect(positionPlus(850, 48, 110, 900)).toEqual({ left: 54, top: 782 });
    expect(positionPlus(2, 48, 110, 900).top).toBe(8);
  });
});
