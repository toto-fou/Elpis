// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/onglet-apparence-perso.test.ts — Paramètres › Apparence : rangée Animations (système, complètes, réduites) et Mes habillages (masquée si la fonction est coupée, menu groupé, Aperçu, Supprimer, assistant). */
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import AppearanceTab from "../../src/components/settings/tabs/AppearanceTab.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import type { SettingsDomain } from "../../src/features/settings/domain";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

const INSTANCE = { id: "elpis", label: "Elpis", desc: "", builtin: true, sw: [] };
const OTHER = { ...INSTANCE, id: "terminal", label: "Terminal" };
const PERSO = {
  id: "perso:a",
  label: "Mon A",
  desc: "",
  builtin: false,
  perso: true,
  sw: ["#111", "#222", "#333"],
};

function monter(over: Record<string, unknown>) {
  const fonctions = {
    loadPersonalSkins: vi.fn(),
    openAssistant: vi.fn(),
    previewSkin: vi.fn(),
    deleteSkin: vi.fn(),
  };
  const etat = reactive({
    settings: { skin: "elpis" },
    APP_SKINS: [INSTANCE, OTHER],
    currentSkin: INSTANCE,
    themeMode: "light",
    personalAvailable: false,
    personalMax: 10,
    skinsInstance: [INSTANCE],
    personalSkins: [],
    ...fonctions,
    ...over,
  });
  const domaine = new Proxy(etat, {
    get: (cible, cle: string) => (cle in cible ? (cible as Record<string, unknown>)[cle] : () => false),
  }) as unknown as SettingsDomain;
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: () => h(AppearanceTab) });
  app.provide(SETTINGS_DOMAIN_KEY, domaine);
  app.mount(hote);
  return { hote, fonctions };
}

describe("Paramètres › Apparence › Mes habillages", () => {
  it("fonction coupée : section absente, menu plat, liste rechargée au montage", async () => {
    const { hote, fonctions } = monter({});
    await nextTick();
    expect(hote.querySelector("#set-mes-habillages")).toBeNull();
    expect(hote.querySelector("optgroup")).toBeNull();
    expect(fonctions.loadPersonalSkins).toHaveBeenCalledTimes(1);
  });

  it("fonction active : menu groupé, pastilles, Aperçu, Supprimer et assistant", async () => {
    const { hote, fonctions } = monter({
      personalAvailable: true,
      APP_SKINS: [INSTANCE, PERSO],
      personalSkins: [PERSO],
    });
    await nextTick();
    expect([...hote.querySelectorAll("optgroup")].map((g) => g.label)).toEqual([
      "Habillages de l'instance",
      "Mes habillages",
    ]);
    const section = hote.querySelector("#set-mes-habillages") as HTMLElement;
    expect(section.textContent).toContain("Mon A");
    expect(section.textContent).toContain("1/10");
    expect(section.querySelectorAll("li span span").length).toBe(3);
    const bouton = (t: string) =>
      [...section.querySelectorAll("button")].find((b) => b.textContent?.includes(t)) as HTMLButtonElement;
    bouton("Aperçu").click();
    bouton("Supprimer").click();
    bouton("Créer avec l'assistant").click();
    expect(fonctions.previewSkin).toHaveBeenCalledWith(expect.objectContaining({ id: "perso:a" }));
    expect(fonctions.deleteSkin).toHaveBeenCalledWith(expect.objectContaining({ id: "perso:a" }));
    expect(fonctions.openAssistant).toHaveBeenCalledWith("apparence");
  });
});

describe("Settings › Appearance: skin enforced by the administrator", () => {
  it("a single skin offered: its name and who set it, no list", () => {
    const { hote } = monter({ APP_SKINS: [INSTANCE] });
    expect(hote.querySelector("#set-skin")).toBeNull();
    const row = hote.querySelector("[data-skin-enforced]");
    expect(row?.textContent).toContain("Elpis");
    expect(row?.textContent).toContain("Imposé par l'administrateur");
  });

  it("several skins offered: the list, no such line", () => {
    const { hote } = monter({});
    expect(hote.querySelector("#set-skin")).not.toBeNull();
    expect(hote.querySelector("[data-skin-enforced]")).toBeNull();
  });
});

describe("Paramètres › Apparence › Animations", () => {
  const boutons = (hote: HTMLElement): HTMLButtonElement[] =>
    Array.from(
      hote.querySelectorAll<HTMLButtonElement>('[aria-labelledby="set-mouvement-lbl"] [role="radio"]'),
    );
  const coches = (hote: HTMLElement): string[] =>
    boutons(hote).map((b) => b.getAttribute("aria-checked") ?? "");

  it("trois choix sous « Mode » ; sans réglage du compte, « Système » est coché", () => {
    const { hote } = monter({});
    expect(hote.querySelector("#set-mouvement-lbl")?.textContent?.trim()).toBe("Animations");
    expect(boutons(hote).map((b) => b.textContent?.trim())).toEqual(["Système", "Complètes", "Réduites"]);
    expect(coches(hote)).toEqual(["true", "false", "false"]);
  });

  it("« Mode » et « Animations » sont deux rangées du même bloc à colonnes partagées : contrôles de même largeur, boutons alignés", () => {
    const { hote } = monter({});
    const blocs = ["set-theme-mode-lbl", "set-mouvement-lbl"].map((id) =>
      hote.querySelector(`[aria-labelledby="${id}"]`)?.closest(".set-colonnes"),
    );
    expect(blocs[0]).toBeTruthy();
    expect(blocs[1]).toBe(blocs[0]);
    expect(Array.from(blocs[0]?.children ?? []).map((r) => r.className)).toEqual(["set-row", "set-row"]);
  });

  it("un clic pose le choix dans les réglages (enregistré avec eux) ; une valeur inconnue revient à « Système »", async () => {
    const settings = reactive<Record<string, unknown>>({ skin: "elpis", ui_motion: "reduced" });
    const { hote } = monter({ settings });
    expect(coches(hote)).toEqual(["false", "false", "true"]);
    boutons(hote)[1]?.click();
    await nextTick();
    expect(settings["ui_motion"]).toBe("full");
    expect(coches(hote)).toEqual(["false", "true", "false"]);
    boutons(hote)[0]?.click();
    await nextTick();
    expect(settings["ui_motion"]).toBe("system");
    settings["ui_motion"] = "turbo";
    await nextTick();
    expect(coches(hote)).toEqual(["true", "false", "false"]);
  });
});
