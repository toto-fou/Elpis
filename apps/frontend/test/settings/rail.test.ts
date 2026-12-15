// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/rail.test.ts — rail des Paramètres : groupes, recherche par libellé et mot-clé, sélection d'une section. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import SettingsRail from "../../src/components/settings/SettingsRail.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import type { SettingsDomain } from "../../src/features/settings/domain";
import { RAIL_GROUPS, filterRail } from "../../src/features/settings/rail";
import { t } from "../../src/platform/i18n";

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
  app = createApp({ render: () => h(SettingsRail) });
  app.provide(SETTINGS_DOMAIN_KEY, proxy as unknown as SettingsDomain);
  app.mount(racine);
  return { rg, racine };
}

describe("rail des Paramètres", () => {
  it("range les 14 entrées en quatre groupes par intention", () => {
    expect(RAIL_GROUPS.map((g) => t(g.title))).toEqual([
      "Mon compte",
      "Interface",
      "Assistant",
      "Outils et données",
    ]);
    expect(RAIL_GROUPS.flatMap((g) => g.entries)).toHaveLength(14);
  });

  it("affiche les 14 entrées d'emblée, sans groupe à déplier", () => {
    const { racine } = monter();
    expect(racine.querySelectorAll("nav button")).toHaveLength(14);
    expect(racine.querySelector("nav [aria-expanded]")).toBeNull();
  });

  it("an entry of a beta feature carries the badge; until the admin makes it available, it disappears", () => {
    const group = RAIL_GROUPS[0]!;
    const entry = {
      id: "fake",
      label: "Fonction fictive",
      icon: "ph-flask",
      keywords: "fictif",
      beta: "fake",
    };
    (group.entries as unknown[]).push(entry);
    try {
      const { racine } = monter();
      const button = [...racine.querySelectorAll("nav button")].find((b) =>
        b.textContent?.includes("Fonction fictive"),
      );
      expect(button?.querySelector(".elpis-beta")?.textContent).toBe("Bêta");
      expect(racine.querySelectorAll("nav .elpis-beta")).toHaveLength(1);
      expect(filterRail("fictif").flatMap((g) => g.entries.map((e) => e.id))).toEqual(["fake"]);
      app?.unmount();
      const hidden = monter("profile", false).racine;
      expect(hidden.querySelectorAll("nav button")).toHaveLength(14);
      expect(hidden.querySelector("nav")!.textContent).not.toContain("Fonction fictive");
      expect(filterRail("fictif", () => false)).toEqual([]);
    } finally {
      (group.entries as unknown[]).pop();
    }
  });

  it("trouve un réglage par son libellé, sans accent ni casse", () => {
    const ids = (q: string): string[] => filterRail(q).flatMap((g) => g.entries.map((e) => e.id));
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
    const ids = (q: string): string[] => filterRail(q).flatMap((g) => g.entries.map((e) => e.id));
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
    expect(appels).toContain("loadTab:secrets");
    expect(bouton.getAttribute("aria-current")).toBe("page");
    expect(
      [...racine.querySelectorAll("nav i.ph")].every((i) => i.getAttribute("aria-hidden") === "true"),
    ).toBe(true);
  });
});
