// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/ligne-active.test.ts — ligne active des menus « / » et « @ » gardée visible : mesurée dans la liste (l'en-tête du menu ne compte plus), descente et remontée sans ligne coupée, première ligne ramenée en haut comme à l'ouverture. */
import { effectScope, nextTick, ref, shallowRef } from "vue";
import { describe, expect, it } from "vitest";

import { suivreLigneActive } from "../../../src/features/chat/composer/ligne-active";

const LIGNE = 30;
const VISIBLE = 100;
const MARGE = 4;
const ENTETE = 33;
const ECRAN = 500;

/** Liste de dix lignes sous un en-tête de menu : rectangles d'écran qui suivent le défilement, offsetTop compté depuis le cadre du menu. */
function menu() {
  let defile = 0;
  const ul = document.createElement("ul");
  Object.defineProperty(ul, "scrollTop", {
    get: () => defile,
    set: (v: number) => {
      defile = Math.max(0, v);
    },
  });
  Object.defineProperty(ul, "clientHeight", { value: VISIBLE });
  ul.getBoundingClientRect = () => new DOMRect(0, ECRAN, 300, VISIBLE);
  for (let i = 0; i < 10; i++) {
    const li = document.createElement("li");
    li.dataset.slashRow = "";
    const y = MARGE + i * LIGNE;
    Object.defineProperty(li, "offsetTop", { value: ENTETE + y });
    Object.defineProperty(li, "offsetHeight", { value: LIGNE });
    li.getBoundingClientRect = () => new DOMRect(0, ECRAN + y - defile, 300, LIGNE);
    ul.appendChild(li);
  }
  const idx = ref(0);
  effectScope().run(() => suivreLigneActive(shallowRef(ul), () => idx.value, "li[data-slash-row]"));
  /** Ligne choisie, puis haut et bas des lignes visibles, relatifs au haut de la liste. */
  async function aller(i: number): Promise<number> {
    idx.value = i;
    await nextTick();
    await nextTick();
    return defile;
  }
  const visible = (i: number): boolean => {
    const haut = MARGE + i * LIGNE - defile;
    return haut >= 0 && haut + LIGNE <= VISIBLE;
  };
  return { aller, visible };
}

describe("ligne active des menus du composeur", () => {
  it("descente : la ligne active entière en bas de la liste, sans l'en-tête du menu en trop", async () => {
    const m = menu();
    expect(await m.aller(5)).toBe(MARGE + 6 * LIGNE - VISIBLE);
    expect(m.visible(5)).toBe(true);
    expect(await m.aller(9)).toBe(MARGE + 10 * LIGNE - VISIBLE);
  });

  it("remontée : la ligne active entière en haut ; la première ramène la liste en haut, comme à l'ouverture", async () => {
    const m = menu();
    await m.aller(9);
    expect(await m.aller(4)).toBe(MARGE + 4 * LIGNE);
    expect(m.visible(4)).toBe(true);
    expect(await m.aller(1)).toBe(MARGE + LIGNE);
    expect(await m.aller(0)).toBe(0);
    expect(m.visible(0)).toBe(true);
  });

  it("ligne déjà entière à l'écran (survol) : la liste ne bouge pas", async () => {
    const m = menu();
    await m.aller(9);
    const avant = await m.aller(8);
    expect(await m.aller(7)).toBe(avant);
  });
});
