// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/choix-editeur.test.ts — choix de l'éditeur dans Apparence : liste pleine largeur, libellé au-dessus, explication dessous, liée à la liste. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import EditorChoice from "../../src/components/settings/EditorChoice.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import type { SettingsDomain } from "../../src/features/settings/domain";
import { NO_SKIN_EDITOR_HELP } from "../../src/features/editor/interface";
import { t } from "../../src/platform/i18n";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function monter(feuille = "/static/css/skins/elpis/editeur.css") {
  const rg = reactive({ settings: {} as { editor_ui?: string }, currentSkin: { editor_css_url: feuille } });
  const racine = document.createElement("div");
  document.body.appendChild(racine);
  app = createApp({ render: () => h(EditorChoice, { fieldId: "champ" }) });
  app.provide(SETTINGS_DOMAIN_KEY, rg as unknown as SettingsDomain);
  app.mount(racine);
  const liste = racine.querySelector("select");
  if (!liste) throw new Error("liste absente");
  return { rg, racine, liste };
}

describe("choix de l'éditeur", () => {
  it("liste pleine largeur à la taille normale, libellé au-dessus, explication dessous", () => {
    const { racine, liste } = monter();
    expect(liste.classList.contains("w-full")).toBe(true);
    expect(liste.classList.contains("set-control--sm")).toBe(false);
    expect(racine.querySelector('label[for="champ"]')?.textContent).toBe("Éditeur");
    expect(liste.getAttribute("aria-describedby")).toBe("champ-aide");
    expect(racine.querySelector("#champ-aide")?.textContent).toContain("fourni par le skin");
  });

  it("selon le skin par défaut, puis classique au choix", async () => {
    const { rg, racine, liste } = monter();
    expect(liste.value).toBe("skin");
    liste.value = "classic";
    liste.dispatchEvent(new Event("change"));
    await nextTick();
    expect(rg.settings.editor_ui).toBe("classic");
    expect(racine.querySelector("#champ-aide")?.textContent).toContain("quel que soit le skin");
  });

  it("explique qu'un skin sans feuille d'éditeur reste classique", () => {
    const { racine } = monter("");
    expect(racine.querySelector("#champ-aide")?.textContent).toBe(t(NO_SKIN_EDITOR_HELP));
  });
});
