// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/history-list.test.ts — historique du volet : une mise à jour du volet (skin, réglages, marque) ne relit la position d'aucune ligne ; un changement de l'historique, si (déplacement animé). */
import { nextTick } from "vue";
import type { InjectionKey } from "vue";
import { afterEach, expect, it, vi } from "vitest";

import ChatSidebar from "../../../src/components/chat/page/ChatSidebar.vue";
import { BAR_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import { barre, demonter, monter } from "./montage";

afterEach(() => {
  vi.restoreAllMocks();
  demonter();
});

it("skin, réglages ou marque changés : aucune lecture de position pendant le rendu du volet", async () => {
  const b = barre();
  const hote = monter(ChatSidebar, [[BAR_DOMAIN_KEY as InjectionKey<object>, b]]);
  const positions = vi.spyOn(Element.prototype, "getBoundingClientRect");
  const d = b as Record<string, unknown>;
  for (const [cle, valeur] of [
    ["currentSkin", { mascot: "kiki" }],
    ["settings", { enable_mcp: true, enable_editor: true }],
    ["brandName", "Atelier"],
  ] as const) {
    d[cle] = valeur;
    await nextTick();
  }
  expect(hote.textContent).toContain("Atelier");
  expect(positions).not.toHaveBeenCalled();
  d["groupedHistory"] = [{ key: "j", label: "Aujourd'hui", items: [{ id: "c2", title: "Revue PR" }] }];
  await nextTick();
  expect(positions).toHaveBeenCalled();
});
