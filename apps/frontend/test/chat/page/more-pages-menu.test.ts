// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/more-pages-menu.test.ts — sous-menu « Plus » du volet latéral : pages selon les droits, page active, position à droite du volet. */
import { describe, expect, it } from "vitest";

import { activeMorePage, morePages, moreMenuPosition } from "../../../src/features/chat/page/more-pages-menu";
import { t } from "../../../src/platform/i18n";

describe("sous-menu « Plus »", () => {
  it("Library with images, Agents with sub-agents, Studio always, in this order", () => {
    const views = (images: boolean, agents = false) => morePages({ images, agents }).map((p) => p.view);
    expect(views(true, true)).toEqual(["bibliotheque", "studio", "agents"]);
    expect(views(true)).toEqual(["bibliotheque", "studio"]);
    expect(views(false, true)).toEqual(["studio", "agents"]);
    expect(views(false)).toEqual(["studio"]);
  });

  it("page active : seulement une page visible du sous-menu", () => {
    const toutes = morePages({ images: true, agents: true });
    expect(activeMorePage("bibliotheque", toutes)?.label).toBe("chat:page.more_pages.library");
    expect(t("chat:page.more_pages.library")).toBe("Bibliothèque");
    expect(activeMorePage("agents", toutes)?.icon).toBe("ph-robot");
    expect(activeMorePage("routines", toutes)).toBeNull();
    expect(activeMorePage("chat", toutes)).toBeNull();
    expect(activeMorePage("agents", morePages({ images: true, agents: false }))).toBeNull();
  });

  it("à droite du volet, aligné sur le déclencheur, jamais hors de la fenêtre", () => {
    expect(moreMenuPosition(300, 260, 110, 900)).toEqual({ left: 266, top: 295 });
    expect(moreMenuPosition(850, 48, 110, 900)).toEqual({ left: 54, top: 782 });
    expect(moreMenuPosition(2, 48, 110, 900).top).toBe(8);
  });
});
