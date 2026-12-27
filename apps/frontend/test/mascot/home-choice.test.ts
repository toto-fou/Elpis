// SPDX-License-Identifier: MIT
/** apps/frontend/test/mascot/home-choice.test.ts — mascotte coupée par défaut, logo par défaut, liste du menu dédié, skin qui apporte la sienne, coupure par l'administrateur. */
import { createApp, ref } from "vue";
import type { App, Ref } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import { createMascot } from "../../src/features/mascot/mascot";
import type { MascotSettings, MascotSurface } from "../../src/features/mascot/mascot";

const CATALOGUE = [
  { id: "boite_or", label: "Coffre" },
  { id: "flamme", label: "Flamme" },
  { id: "fantome", label: "Fantôme" },
];

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
});

/** Monte la mascotte dans un composant : elle pose des écouteurs et ses nettoyages. */
function monter(
  reglages: MascotSettings,
  skin: { mascot?: string; label?: string } | null = null,
): { m: MascotSurface; settings: Ref<MascotSettings> } {
  const settings = ref<MascotSettings>({ mascottes_catalogue: CATALOGUE, mascottes_on: true, ...reglages });
  let m: MascotSurface | undefined;
  app = createApp({
    setup() {
      m = createMascot(
        { settings, messages: ref([]), isStreaming: ref(false), currentView: ref("chat") },
        { currentSkin: ref(skin) },
      );
      return () => null;
    },
  });
  app.mount(document.createElement("div"));
  return { m: m as MascotSurface, settings };
}

describe("accueil d'un nouveau chat", () => {
  it("logo par défaut, même avec une mascotte stockée ou mise en avant par l'administrateur", () => {
    expect(monter({}).m.mascotId.value).toBe("");
    app?.unmount();
    const { m } = monter({ welcome_mascot: "flamme" });
    expect(m.mascotId.value).toBe("");
    expect(m.mascotVisible.value).toBe(false);
  });

  it("le logo vient d'abord, la mascotte mise en avant ensuite", () => {
    const { m } = monter({ welcome_mascot: "flamme" });
    expect(m.homeChoices.value.map((c) => c.id)).toEqual(["", "flamme", "boite_or", "fantome"]);
    expect(m.homeChoices.value[0]?.label).toBe("Logo");
  });

  it("choisir un personnage l'active, choisir le logo la coupe", () => {
    const { m, settings } = monter({});
    m.chooseHome("fantome");
    expect(settings.value).toMatchObject({ welcome_mascot_on: true, welcome_mascot: "fantome" });
    expect(m.mascotId.value).toBe("fantome");
    m.chooseHome("");
    expect(settings.value.welcome_mascot_on).toBe(false);
    expect(m.mascotId.value).toBe("");
  });

  it("the skin's mascot waits for the account's settings: one that turned it off never sees it", () => {
    const { m, settings } = monter({ mascottes_on: undefined } as never, { mascot: "olivia" });
    expect(m.mascotPending.value, "no logo flashes meanwhile").toBe(true);
    expect(m.mascotId.value).toBe("");
    settings.value = { ...settings.value, mascottes_on: true, welcome_mascot_on: false };
    expect(m.mascotId.value).toBe("");
    settings.value = { ...settings.value, welcome_mascot_on: undefined } as never;
    expect(m.mascotId.value).toBe("olivia");
  });

  it("ne suit que les mascottes proposées par l'administrateur", () => {
    const { m } = monter({
      welcome_mascot_on: true,
      welcome_mascot: "flamme",
      mascottes_actives: ["fantome"],
    });
    expect(m.mascotId.value).toBe("");
    expect(m.homeChoices.value.map((c) => c.id)).toEqual(["", "fantome"]);
  });

  it("un skin qui apporte sa mascotte l'affiche, jusqu'à ce que le compte la coupe", () => {
    const { m, settings } = monter({ welcome_mascot: "flamme" }, { mascot: "kiki", label: "Kiki" });
    expect(m.mascotId.value).toBe("kiki");
    expect(m.homeChoices.value).toEqual([
      { id: "", label: "Logo" },
      { id: "kiki", label: "Kiki" },
    ]);
    m.chooseHome("");
    expect(m.mascotId.value).toBe("");
    m.chooseHome("kiki");
    expect(m.mascotId.value).toBe("kiki");
    expect(settings.value.welcome_mascot).toBe("flamme");
  });

  it("l'administrateur coupe tout, y compris une mascotte activée ou apportée par le skin", () => {
    expect(
      monter({ mascottes_on: false, welcome_mascot_on: true, welcome_mascot: "flamme" }).m.mascotId.value,
    ).toBe("");
    app?.unmount();
    const { m } = monter({ mascottes_on: false }, { mascot: "kiki" });
    expect(m.mascotId.value).toBe("");
    expect(m.mascotsOffered.value).toBe(false);
  });
});
