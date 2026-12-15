// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/layers.test.ts — menus de l'interface moderne : Échap ferme le menu du dessus, sinon la cascade continue ; explorateur posé sur le code. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { pushLayer, explorerOverlaid, closeOpenLayer, keepInFrame } from "../../src/features/editor/layers";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Échap", () => {
  it("rien d'ouvert : la cascade continue", () => {
    expect(closeOpenLayer()).toBe(false);
  });

  it("le menu du dessus d'abord ; retiré, il ne se ferme plus", () => {
    const below = vi.fn();
    const above = vi.fn();
    const removeBelow = pushLayer(below);
    const removeAbove = pushLayer(above);
    expect(closeOpenLayer()).toBe(true);
    expect(above).toHaveBeenCalledOnce();
    expect(below).not.toHaveBeenCalled();
    removeAbove();
    expect(closeOpenLayer()).toBe(true);
    expect(below).toHaveBeenCalledOnce();
    removeBelow();
    expect(closeOpenLayer()).toBe(false);
  });
});

describe("menu dans son cadre", () => {
  function menuIn(frame: Partial<DOMRect>, box: Partial<DOMRect>): HTMLElement {
    document.body.innerHTML = '<div class="elpis-ed-corps"><div id="m"></div></div>';
    const m = document.getElementById("m") as HTMLElement;
    (m.parentElement as HTMLElement).getBoundingClientRect = () => frame as DOMRect;
    m.getBoundingClientRect = () => box as DOMRect;
    return m;
  }

  it("débordement à gauche ou à droite : décalé d'autant, marge comprise", () => {
    const left = menuIn({ left: 100, right: 500 }, { left: 40, right: 280 });
    keepInFrame(left);
    expect(left.style.translate).toBe("66px");
    const right = menuIn({ left: 0, right: 400 }, { left: 200, right: 430 });
    keepInFrame(right);
    expect(right.style.translate).toBe("-36px");
  });

  it("menu en pleine entrée (échelle et glissement) : bords lus sans sa transformation", () => {
    const entering = menuIn({ left: 0, right: 400 }, { left: 200, right: 200 + 0.97 * 230 });
    entering.style.transform = "matrix(0.97, 0, 0, 0.97, 0, -6)";
    entering.style.transformOrigin = "0px 0px";
    keepInFrame(entering);
    expect(entering.style.translate).toBe("-36px");
  });

  it("dans le cadre, ou sans cadre : pas de décalage", () => {
    const inside = menuIn({ left: 0, right: 400 }, { left: 100, right: 300 });
    inside.style.translate = "12px";
    keepInFrame(inside);
    expect(inside.style.translate).toBe("");
    keepInFrame(null);
    const only = document.createElement("div");
    keepInFrame(only);
    expect(only.style.translate).toBe("");
  });
});

describe("explorateur", () => {
  it("posé sur le code seulement s'il est en position absolue", () => {
    expect(explorerOverlaid()).toBe(false);
    document.body.innerHTML = '<div class="elpis-ed-explorateur"></div>';
    expect(explorerOverlaid()).toBe(false);
    (document.querySelector(".elpis-ed-explorateur") as HTMLElement).style.position = "absolute";
    expect(explorerOverlaid()).toBe(true);
  });
});
