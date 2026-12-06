// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/ligne-active.ts — garde visible la ligne active d'une liste de suggestions (« @ », « / ») en ne faisant défiler que la liste, jamais la page. */
import { nextTick, watch } from "vue";
import type { ShallowRef } from "vue";

export function suivreLigneActive(
  liste: Readonly<ShallowRef<HTMLElement | null>>,
  index: () => number,
  selecteur: string,
): void {
  watch(index, async (i) => {
    await nextTick();
    const el = liste.value;
    const ligne = el?.querySelectorAll<HTMLElement>(selecteur)[i];
    if (!el || !ligne) return;
    // Mesurée dans la zone visible de la liste (offsetTop comptait l'en-tête du menu) ; la première ligne ramène en haut, comme à l'ouverture.
    const cadre = el.getBoundingClientRect().top + el.clientTop;
    const r = ligne.getBoundingClientRect();
    if (i === 0) el.scrollTop = 0;
    else if (r.bottom - cadre > el.clientHeight) el.scrollTop += r.bottom - cadre - el.clientHeight;
    else if (r.top < cadre) el.scrollTop -= cadre - r.top;
  });
}
