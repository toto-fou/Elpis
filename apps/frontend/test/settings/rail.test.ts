// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/rail.test.ts — rail des Paramètres : groupes, recherche par libellé et mot-clé, sélection d'une section. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import RailParametres from "../../src/components/settings/RailParametres.vue";
import { CLE_REGLAGES } from "../../src/features/settings/domaine";
import type { DomaineReglages } from "../../src/features/settings/domaine";
import { GROUPES_RAIL, filtrerRail } from "../../src/features/settings/rail";

let app: App | null = null;
const appels: string[] = [];
afterEach(() => {
  app?.unmount();
  app = null;
  appels.length = 0;
  document.body.innerHTML = "";
});

function monter(
  onglet = "profile",
  available = true,
): {
  rg: { settingsTab: string; settingsSections: Record<string, string> };
  racine: HTMLElement;
} {
  const rg = reactive({
    settingsTab: onglet,
    settingsSections: {},
    isBetaAvailable: () => available,
  }) as unknown as {
    settingsTab: string;
    settingsSections: Record<string, string>;
  };
  const proxy = new Proxy(rg, {
    get(c, cle: string) {
      if (cle in c) return (c as Record<string, unknown>)[cle];
      return (...args: unknown[]) => appels.push([cle, ...args].join(":"));
    },
    set(c, cle: string, v: unknown) {
      (c as Record<string, unknown>)[cle] = v;
      return true;
    },
  });
  const racine = document.createElement("div");
  document.body.appendChild(racine);
  app = createApp({ render: () => h(RailParametres) });
  app.provide(CLE_REGLAGES, proxy as unknown as DomaineReglages);
  app.mount(racine);
  return { rg, racine };
}

describe("rail des Paramètres", () => {
  it("range les 13 entrées en quatre groupes par intention", () => {
    expect(GROUPES_RAIL.map((g) => g.titre)).toEqual([
      "Mon compte",
      "Interface",
      "Assistant",
      "Outils et données",
    ]);
    expect(GROUPES_RAIL.flatMap((g) => g.entrees)).toHaveLength(13);
  });

  it("affiche les 13 entrées d'emblée, sans groupe à déplier", () => {
    const { racine } = monter();
    expect(racine.querySelectorAll("nav button")).toHaveLength(13);
    expect(racine.querySelector("nav [aria-expanded]")).toBeNull();
  });

  it("an entry of a beta feature carries the badge; until the admin makes it available, it disappears", () => {
    const group = GROUPES_RAIL[0]!;
    const entry = {
      id: "fake",
      libelle: "Fonction fictive",
      icone: "ph-flask",
      mots: "fictif",
      beta: "fake",
    };
    (group.entrees as unknown[]).push(entry);
    try {
      const { racine } = monter();
      const button = [...racine.querySelectorAll("nav button")].find((b) =>
        b.textContent?.includes("Fonction fictive"),
      );
      expect(button?.querySelector(".elpis-beta")?.textContent).toBe("Bêta");
      expect(racine.querySelectorAll("nav .elpis-beta")).toHaveLength(1);
      expect(filtrerRail("fictif").flatMap((g) => g.entrees.map((e) => e.id))).toEqual(["fake"]);
      app?.unmount();
      const hidden = monter("profile", false).racine;
      expect(hidden.querySelectorAll("nav button")).toHaveLength(13);
      expect(hidden.querySelector("nav")!.textContent).not.toContain("Fonction fictive");
      expect(filtrerRail("fictif", () => false)).toEqual([]);
    } finally {
      (group.entrees as unknown[]).pop();
    }
  });

  it("trouve un réglage par son libellé, sans accent ni casse", () => {
    const ids = (q: string): string[] => filtrerRail(q).flatMap((g) => g.entrees.map((e) => e.id));
    expect(ids("habillage")).toEqual(["appearance"]);
    expect(ids("TOKEN")).toEqual(["usage", "secrets"]);
    expect(ids("Comptes Git")).toEqual(["secrets"]);
    expect(ids("github")).toEqual(["secrets"]);
    expect(ids("Connexions")).toEqual(["secrets"]);
    expect(ids("Jetons d'accès")).toEqual(["secrets"]);
    expect(ids("memoire")).toEqual(["memory"]);
    expect(ids("zzz")).toEqual([]);
  });

  it("trouve aussi par une section, et l'ouvre", async () => {
    const ids = (q: string): string[] => filtrerRail(q).flatMap((g) => g.entrees.map((e) => e.id));
    expect(ids("mascotte")).toEqual(["appearance"]);
    expect(ids("dictee")).toEqual(["chat"]);
    expect(ids("indentation")).toEqual(["features"]);
    const { rg, racine } = monter();
    const champ = racine.querySelector<HTMLInputElement>("[data-rail-recherche]")!;
    champ.value = "mascotte";
    champ.dispatchEvent(new Event("input"));
    await nextTick();
    racine.querySelector<HTMLButtonElement>("nav button")!.click();
    await nextTick();
    expect(rg.settingsTab).toBe("appearance");
    expect(rg.settingsSections["appearance"]).toBe("mascotte");
  });

  it("filtre le rail, affiche l'absence de résultat", async () => {
    const { racine } = monter();
    const champ = racine.querySelector<HTMLInputElement>("[data-rail-recherche]")!;
    champ.value = "contexte";
    champ.dispatchEvent(new Event("input"));
    await nextTick();
    expect(racine.querySelector("nav")!.textContent).toContain("Compaction");
    expect(racine.querySelector("nav")!.textContent).not.toContain("Profil");
    champ.value = "zzz";
    champ.dispatchEvent(new Event("input"));
    await nextTick();
    expect(racine.textContent).toContain("Aucun réglage trouvé.");
  });

  it("choisit une section et charge ses données ; icônes masquées aux lecteurs d'écran", async () => {
    const { rg, racine } = monter();
    const bouton = [...racine.querySelectorAll("nav button")].find((b) =>
      b.textContent?.includes("Secrets"),
    ) as HTMLButtonElement;
    bouton.click();
    await nextTick();
    expect(rg.settingsTab).toBe("secrets");
    expect(appels).toContain("chargerOnglet:secrets");
    expect(bouton.getAttribute("aria-current")).toBe("page");
    expect(
      [...racine.querySelectorAll("nav i.ph")].every((i) => i.getAttribute("aria-hidden") === "true"),
    ).toBe(true);
  });
});
