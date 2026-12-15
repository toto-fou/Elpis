// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/sections.test.ts — settings sub-menus: sections and their locks, section shown and remembered, component rendering. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import SettingsSubmenu from "../../src/components/settings/SettingsSubmenu.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import type { SettingsDomain } from "../../src/features/settings/domain";
import { RAIL_GROUPS, railEntry } from "../../src/features/settings/rail";
import { currentSection, sectionLock, foundSection } from "../../src/features/settings/sections";
import type { SectionsContext } from "../../src/features/settings/sections";

const contexte = (extra: Partial<SectionsContext> = {}): SectionsContext => ({
  settingsSections: {},
  settings: { enable_editor: true, image_ready: true, image_prefs: {} },
  features: { voice_stt: true },
  mascotsOffered: true,
  ...extra,
});
const ids = (onglet: string): string[] => (railEntry(onglet)?.sections ?? []).map((s) => s.id);
const locked = (c: SectionsContext, onglet: string): string[] =>
  ids(onglet).filter((id) => sectionLock(c, onglet, id));

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("sections", () => {
  it("chaque section a un identifiant unique dans son onglet, un libellé et une aide", () => {
    for (const e of RAIL_GROUPS.flatMap((g) => g.entries)) {
      const liste = e.sections ?? [];
      expect(new Set(liste.map((s) => s.id)).size, e.id).toBe(liste.length);
      for (const s of liste) expect(s.label && s.help && s.icon, `${e.id}/${s.id}`).toBeTruthy();
    }
  });

  it("Skills se divise en Global et Perso, Global d'abord", () => {
    expect(ids("skills")).toEqual(["global", "perso"]);
    expect(currentSection(contexte(), "skills")?.id).toBe("global");
    expect(foundSection("skills", "learned")).toBe("global");
  });

  it("une entrée sans sections n'a pas de sous-menu", () => {
    expect(ids("profile")).toEqual([]);
    expect(currentSection(contexte(), "profile")).toBeNull();
  });

  it("verrouille, sans le masquer, ce que le compte ou l'instance n'a pas", () => {
    expect(ids("features")).toEqual(["modules", "images", "editeur"]);
    expect(locked(contexte(), "features")).toEqual([]);
    expect(locked(contexte({ mascotsOffered: false }), "appearance")).toEqual(["mascotte"]);
    expect(locked(contexte({ features: {} }), "chat")).toEqual(["voix"]);
    expect(locked(contexte({ settings: {} }), "features")).toEqual(["images", "editeur"]);
  });

  it("module éteint : le compte peut agir ; fonction absente : il demande à l'administrateur", () => {
    const coupe = contexte({ settings: { image_ready: true, image_prefs: {}, image_enabled: false } });
    expect(sectionLock(coupe, "features", "images")?.moduleOff).toBe(true);
    expect(sectionLock(coupe, "features", "editeur")?.moduleOff).toBe(true);
    const absent = sectionLock(contexte({ settings: {} }), "features", "images");
    expect(absent?.moduleOff).toBeUndefined();
    expect(absent?.reason).toContain("administrateur");
  });
});

describe("section affichée", () => {
  it("revient à la dernière choisie, même verrouillée, sinon à la première", () => {
    const c = contexte({ settingsSections: { features: "editeur" } });
    expect(currentSection(c, "features")?.id).toBe("editeur");
    expect(currentSection({ ...c, settings: {} }, "features")?.id).toBe("editeur");
    expect(currentSection(contexte(), "chat")?.id).toBe("conversation");
  });

  it("la recherche désigne la section, sans accent ni casse", () => {
    expect(foundSection("appearance", "MASCOTTE")).toBe("mascotte");
    expect(foundSection("appearance", "english")).toBeNull();
    expect(foundSection("appearance", "éditeur sombre")).toBe("editeur");
    expect(foundSection("chat", "dictée")).toBe("voix");
    expect(foundSection("chat", "")).toBeNull();
    expect(foundSection("profile", "x")).toBeNull();
  });
});

describe("composant", () => {
  function monter(onglet: string, extra: Partial<SectionsContext> = {}) {
    const rg = reactive({ settingsTab: onglet, ...contexte(extra) });
    const racine = document.createElement("div");
    document.body.appendChild(racine);
    app = createApp({ render: () => h(SettingsSubmenu) });
    app.provide(SETTINGS_DOMAIN_KEY, rg as unknown as SettingsDomain);
    app.mount(racine);
    return { rg, racine };
  }

  it("rien sans sections ; les parties verrouillées restent dans le bandeau", () => {
    expect(monter("profile").racine.querySelector("[data-sous-menu]")).toBeNull();
    app?.unmount();
    const seule = monter("features", { settings: {} }).racine;
    expect(seule.querySelectorAll("[data-sous-menu] nav button")).toHaveLength(3);
    expect(seule.querySelectorAll("[data-sous-menu] nav .ph-lock-simple")).toHaveLength(2);
  });

  it("masque le bandeau de Skills pendant le détail ou le formulaire d'un skill", async () => {
    const { rg, racine } = monter("skills");
    expect(racine.querySelector("[data-sous-menu]")).not.toBeNull();
    (rg as unknown as { skillEditMode: string }).skillEditMode = "create";
    await nextTick();
    expect(racine.querySelector("[data-sous-menu]")).toBeNull();
    (rg as unknown as { skillEditMode: string }).skillEditMode = "";
    await nextTick();
    expect(racine.querySelector("[data-sous-menu]")).not.toBeNull();
  });

  it("marque la section ouverte et la change au clic ; aucune liste déroulante", async () => {
    const { rg, racine } = monter("chat");
    const courant = (): string | undefined =>
      racine.querySelector<HTMLElement>('[aria-current="page"]')?.dataset["section"];
    expect(courant()).toBe("conversation");
    racine.querySelector<HTMLButtonElement>('[data-section="affichage"]')!.click();
    await nextTick();
    expect(rg.settingsSections["chat"]).toBe("affichage");
    expect(courant()).toBe("affichage");
    expect(racine.querySelector("select")).toBeNull();
    expect(
      [...racine.querySelectorAll("nav i.ph")].every((i) => i.getAttribute("aria-hidden") === "true"),
    ).toBe(true);
  });

  it("montre l'aide de la section à la demande, la referme en changeant de section", async () => {
    const { racine } = monter("chat");
    const bouton = racine.querySelector<HTMLButtonElement>("[data-aide-bouton]")!;
    const ligne = racine.querySelector<HTMLElement>("[data-aide-ligne]")!;
    expect(bouton.getAttribute("aria-expanded")).toBe("false");
    expect(bouton.getAttribute("aria-controls")).toBe(ligne.id);
    expect(ligne.textContent).toContain("Comportement des conversations");
    bouton.click();
    await nextTick();
    expect(bouton.getAttribute("aria-expanded")).toBe("true");
    racine.querySelector<HTMLButtonElement>('[data-section="affichage"]')!.click();
    await nextTick();
    expect(bouton.getAttribute("aria-expanded")).toBe("false");
    expect(ligne.textContent).toContain("Présentation du fil");
  });
});
