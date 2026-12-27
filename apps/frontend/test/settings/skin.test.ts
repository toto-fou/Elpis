// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/habillage.test.ts — habillage de la page : classes du body sans retouche inutile, mémoire du navigateur, et le script d'avant le premier rendu du cœur qui la relit (même forme). */
import { nextTick, ref } from "vue";
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SCRIPT_HABILLAGE } from "@elpis/contracts";
import { createAppearance } from "../../src/features/settings/appearance";
import {
  withStylesheets,
  SKIN_STORAGE_KEY,
  openingSkin,
  applySkin,
  skinSettings,
} from "../../src/features/settings/skin";
import type { AppliedSkin } from "../../src/features/settings/skin";
import type { SettingsContext, AppSettings, VueApi } from "../../src/features/settings/types";
import { storedMotionChoice, reducedMotion } from "../../src/platform/motion";
import { clientSurFetch, json } from "../aides";

const TERMINAL: AppliedSkin = {
  id: "terminal",
  palette: "",
  mode: "dark",
  dark: true,
  base: false,
  stylesheets: [],
};

/** What the core writes on the page: the instance's default skin (`pageSkin`). */
const SERVED = { id: "elpis", p: "", b: false, f: [] as string[], enforced: false };

/** The page's template, with this skin on it. */
function template(skin: object): HTMLElement {
  let el = document.getElementById("elpis-habillages");
  if (!el) {
    el = document.createElement("template");
    el.id = "elpis-habillages";
    document.head.append(el);
  }
  el.dataset["skin"] = JSON.stringify(skin);
  return el;
}

afterEach(() => {
  document.body.className = "";
  document.getElementById("elpis-habillages")?.remove();
  for (const l of document.head.querySelectorAll("link[data-habillage]")) l.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** Stockage du navigateur refusé (navigation privée stricte, données de site bloquées). */
function refuserStockage(): void {
  const refus = (): never => {
    throw new DOMException("refusé", "SecurityError");
  };
  vi.stubGlobal("localStorage", { getItem: refus, setItem: refus });
}

/** Fin de chargement des liens posés (happy-dom ne charge ni feuille ni police) : une feuille chargée a son `sheet`. */
function charges(): void {
  for (const l of document.head.querySelectorAll<HTMLLinkElement>("link[data-habillage]")) {
    if (l.rel === "stylesheet" && !l.sheet)
      Object.defineProperty(l, "sheet", { value: { disabled: false }, configurable: true });
    l.dispatchEvent(new Event("load"));
  }
}

/** Classes posées par le script du cœur sur un body vierge, et le HTML qu'il écrit, placé juste après le modèle d'une page neuve (début) ou en fin de tête de la même page (fin). */
function rejouerScript(
  sombreSysteme = false,
  ou: "debut" | "fin" = "debut",
  served: object = SERVED,
): { classes: string[]; ecrit: string[] } {
  document.body.className = "";
  const ecrit: string[] = [];
  const ajoutes: Element[] = [];
  const ici = document.createElement("script");
  if (ou === "debut") template(served).after(ici);
  else {
    const avant = document.createElement("meta");
    document.head.append(avant, ici);
    ajoutes.push(avant);
  }
  ajoutes.push(ici);
  vi.spyOn(document, "currentScript", "get").mockReturnValue(ici);
  vi.spyOn(document, "write").mockImplementation((...html: string[]) => void ecrit.push(html.join("")));
  vi.spyOn(window, "matchMedia").mockReturnValue({ matches: sombreSysteme } as MediaQueryList);
  new Function(SCRIPT_HABILLAGE)();
  for (const e of ajoutes) e.remove();
  return { classes: [...document.body.classList].sort(), ecrit };
}

describe("applySkin", () => {
  it("pose skin, palette, sombre et surface ; retire ceux d'avant", async () => {
    document.body.className = "h-full elpis-skin-elpis elpis-palette-argile";
    await applySkin(TERMINAL);
    expect([...document.body.classList].sort()).toEqual(
      ["elpis-app-dark", "elpis-dark-surface", "elpis-skin-terminal", "h-full"].sort(),
    );
    await applySkin({ ...TERMINAL, id: "emeraude", mode: "light", dark: false, base: true });
    expect([...document.body.classList].sort()).toEqual(
      ["elpis-dark-surface", "elpis-skin-emeraude", "h-full"].sort(),
    );
    await applySkin({ ...TERMINAL, id: "perso:mon-style", palette: "x y", dark: false });
    expect(document.body.className).toBe("h-full elpis-skin-perso");
  });

  it("le même habillage reposé ne touche pas au body (aucun recalcul de style)", async () => {
    await applySkin({ ...TERMINAL, palette: "nuit" });
    const mutations: MutationRecord[] = [];
    const obs = new MutationObserver((m) => mutations.push(...m));
    obs.observe(document.body, { attributes: true });
    await applySkin({ ...TERMINAL, palette: "nuit" });
    await Promise.resolve();
    obs.disconnect();
    expect(mutations).toEqual([]);
  });

  it("feuille d'un skin servi : liée pour l'actif, retirée au retour", async () => {
    await applySkin({ ...TERMINAL, id: "perso:x", stylesheets: ["/api/skins/perso/x/skin.css?v=1"] });
    expect(document.getElementById("elpis-plugin-skin")?.getAttribute("href")).toBe(
      "/api/skins/perso/x/skin.css?v=1",
    );
    await applySkin(TERMINAL);
    expect(document.getElementById("elpis-plugin-skin")).toBeNull();
  });
});

describe("mémoire du navigateur", () => {
  it("gardée à chaque pose, relue telle quelle à la page suivante ; réglages de départ qui en découlent", async () => {
    expect(openingSkin()).toBeNull();
    expect(skinSettings()).toEqual({
      skin: "olivia",
      skin_palette: "",
      dark_mode: false,
      dark_mode_auto: false,
    });
    const f = "/api/skins/perso/f/skin.css?v=1";
    await applySkin({ ...TERMINAL, palette: "nuit", mode: "system", base: true, stylesheets: [f] });
    rejouerScript();
    expect(openingSkin()).toEqual({ id: "terminal", p: "nuit", m: "system", b: true, f: [f] });
    expect(skinSettings()).toEqual({
      skin: "terminal",
      skin_palette: "nuit",
      dark_mode: false,
      dark_mode_auto: true,
    });
  });

  it("valeur illisible ou stockage refusé : le défaut de l'instance, rien ne casse", async () => {
    const servie = "/api/skins/x/skin.css?v=3a";
    template({ id: "elpis", m: "rose", f: [1, "/a.css", "https://ailleurs/x.css", servie] });
    expect(openingSkin()).toEqual({ id: "elpis", p: "", m: "light", b: false, f: [servie] });
    template({}).dataset["skin"] = "{pas du json";
    expect(openingSkin()).toBeNull();
    const emerald = { ...SERVED, id: "emeraude", b: true };
    localStorage.setItem(SKIN_STORAGE_KEY, "{pas du json");
    rejouerScript(false, "debut", emerald);
    expect(openingSkin()).toMatchObject({ id: "emeraude", m: "light", b: true });
    refuserStockage();
    rejouerScript(false, "debut", emerald);
    expect(skinSettings()).toMatchObject({ skin: "emeraude", dark_mode: false });
    await expect(applySkin(TERMINAL)).resolves.toBeUndefined();
    expect(document.body.classList.contains("elpis-skin-terminal")).toBe(true);
  });
});

describe("script d'avant le premier rendu (apps/core/src/web/pages.ts)", () => {
  it("nothing kept: the instance's default, in light mode, with its palette and dark base", () => {
    expect(rejouerScript()).toEqual({ classes: ["elpis-skin-elpis"], ecrit: [] });
    expect(rejouerScript(true, "debut", { ...SERVED, p: "argile" }).classes).toEqual([
      "elpis-palette-argile",
      "elpis-skin-elpis",
    ]);
    expect(rejouerScript(false, "debut", { ...SERVED, id: "emeraude", b: true }).classes).toEqual([
      "elpis-dark-surface",
      "elpis-skin-emeraude",
    ]);
    expect(rejouerScript(false, "debut", { ...SERVED, id: "" }).classes).toEqual([]);
  });

  it("enforced default: it wins over the skin kept in the browser, whose mode stays", async () => {
    const personal = "/api/skins/perso/x/skin.css?v=1";
    const imported = "/api/skins/brume/skin.css?v=2";
    await applySkin({ ...TERMINAL, id: "perso:x", palette: "nuit", base: true, stylesheets: [personal] });
    const enforced = { ...SERVED, id: "brume", f: [imported], enforced: true };
    expect(rejouerScript(false, "debut", enforced).classes).toEqual([
      "elpis-app-dark",
      "elpis-dark-surface",
      "elpis-skin-brume",
    ]);
    expect(rejouerScript(false, "fin").ecrit.join()).toContain(`href="${imported}"`);
    expect(openingSkin()).toEqual({ id: "brume", p: "", m: "dark", b: false, f: [imported] });
    expect(rejouerScript(false, "debut", { ...enforced, enforced: false }).classes).toContain(
      "elpis-skin-perso",
    );
  });

  it("relit ce que applySkin garde : mêmes classes", async () => {
    for (const h of [
      TERMINAL,
      { ...TERMINAL, id: "elpis", palette: "argile", mode: "light", dark: false } as const,
      { ...TERMINAL, id: "emeraude", mode: "light", dark: false, base: true } as const,
      { ...TERMINAL, id: "", mode: "dark" } as const,
    ]) {
      await applySkin(h);
      const attendues = [...document.body.classList].sort();
      expect(rejouerScript().classes).toEqual(attendues);
    }
  });

  it("suivre le système : sombre selon la préférence du poste", async () => {
    await applySkin({ ...TERMINAL, mode: "system", dark: false });
    expect(rejouerScript(false).classes).toEqual(["elpis-skin-terminal"]);
    expect(rejouerScript(true).classes).toEqual([
      "elpis-app-dark",
      "elpis-dark-surface",
      "elpis-skin-terminal",
    ]);
  });

  it("habillage personnel : classe perso et feuille du compte ; une URL hors /api/skins n'est pas écrite", async () => {
    const url = "/api/skins/perso/mon-style/skin.css?v=3a9f";
    await applySkin({
      ...TERMINAL,
      id: "perso:mon-style",
      mode: "light",
      dark: false,
      stylesheets: [url],
    });
    expect(rejouerScript()).toEqual({ classes: ["elpis-skin-perso"], ecrit: [] });
    expect(rejouerScript(false, "fin")).toEqual({
      classes: [],
      ecrit: [`<link rel="stylesheet" id="elpis-plugin-skin" data-habillage href="${url}">`],
    });
    localStorage.setItem(
      SKIN_STORAGE_KEY,
      JSON.stringify({ id: "x", f: ['/api/skins/a"><script>.css', "https://ailleurs/skin.css"] }),
    );
    expect(rejouerScript()).toEqual({ classes: ["elpis-skin-x"], ecrit: [] });
  });

  it("stockage refusé : le défaut de l'instance en clair, sans erreur", () => {
    refuserStockage();
    expect(rejouerScript().classes).toEqual(["elpis-skin-elpis"]);
  });
});

describe("feuilles de l'habillage actif seulement (modèle de la page)", () => {
  const V = "?v=B1";
  beforeEach(() => {
    document.head.insertAdjacentHTML(
      "beforeend",
      `<link rel="stylesheet" href="static/css/style.css${V}">` +
        '<template id="elpis-habillages">' +
        `<link rel="stylesheet" href="static/css/skins/elpis/skin.css${V}" data-habillage="elpis">` +
        '<link rel="preload" href="static/css/skins/terminal/polices/jb.woff2" as="font" type="font/woff2" crossorigin data-habillage="terminal">' +
        `<link rel="stylesheet" href="static/css/skins/terminal/polices.css${V}" data-habillage="terminal">` +
        `<link rel="stylesheet" href="static/css/skins/terminal/skin.css${V}" data-habillage="terminal">` +
        "</template>" +
        `<link rel="stylesheet" href="static/css/style.tailwind.css${V}">`,
    );
  });
  afterEach(() => {
    document.head.innerHTML = "";
  });
  const poses = (): string[] =>
    [...document.head.querySelectorAll("link[data-habillage]")].map((l) => l.getAttribute("href") ?? "");

  it("charge les feuilles et la police du skin entre style.css et Tailwind, puis bascule les classes", async () => {
    document.body.className = "elpis-skin-elpis";
    const fin = applySkin(TERMINAL);
    await Promise.resolve();
    expect(document.body.className).toBe("elpis-skin-elpis");
    expect(poses().sort()).toEqual(
      [
        `static/css/skins/terminal/polices.css${V}`,
        `static/css/skins/terminal/skin.css${V}`,
        "static/css/skins/terminal/polices/jb.woff2",
      ].sort(),
    );
    const ordre = [...document.head.children].map((e) => e.getAttribute("href") ?? e.id);
    expect(ordre.indexOf("elpis-habillages")).toBeLessThan(
      ordre.indexOf(`static/css/skins/terminal/skin.css${V}`),
    );
    expect(ordre.indexOf(`static/css/skins/terminal/skin.css${V}`)).toBeLessThan(
      ordre.indexOf(`static/css/style.tailwind.css${V}`),
    );
    charges();
    await fin;
    expect(document.body.classList.contains("elpis-skin-terminal")).toBe(true);
  });

  it("deux choix rapprochés : le dernier l'emporte", async () => {
    const a = applySkin(TERMINAL);
    const b = applySkin({ ...TERMINAL, id: "elpis", dark: false, mode: "light" });
    charges();
    await Promise.all([a, b]);
    expect(document.body.className).toBe("elpis-skin-elpis");
  });

  it("tab icon of a skin: never waited for, gone with the skin", async () => {
    const model = document.getElementById("elpis-habillages") as HTMLTemplateElement;
    model.innerHTML += '<link rel="icon" href="static/css/skins/olivia/icon.svg" data-habillage="olivia">';
    await applySkin({ ...TERMINAL, id: "olivia" });
    expect(document.body.classList.contains("elpis-skin-olivia")).toBe(true);
    expect(poses()).toEqual(["static/css/skins/olivia/icon.svg"]);
    const back = applySkin(TERMINAL);
    charges();
    await back;
    expect(poses()).not.toContain("static/css/skins/olivia/icon.svg");
  });

  it("feuilles déjà posées : bascule immédiate, aucune en double", async () => {
    const a = applySkin(TERMINAL);
    charges();
    await a;
    const b = applySkin({ ...TERMINAL, id: "elpis" });
    charges();
    await b;
    const n = poses().length;
    void applySkin(TERMINAL);
    expect(document.body.classList.contains("elpis-skin-terminal")).toBe(true);
    expect(poses()).toHaveLength(n);
  });

  it("feuille servie : marquée elpis-plugin-skin, retirée au retour à un intégré", async () => {
    const url = "/api/skins/perso/x/skin.css?v=1";
    await applySkin({ ...TERMINAL, id: "perso:x", stylesheets: [url] });
    expect(document.getElementById("elpis-plugin-skin")?.getAttribute("href")).toBe(url);
    const retour = applySkin(TERMINAL);
    charges();
    await retour;
    expect(document.getElementById("elpis-plugin-skin")).toBeNull();
    expect(poses()).not.toContain(url);
  });

  it("feuille servie : en fin de tête, après Tailwind", async () => {
    await applySkin({ ...TERMINAL, id: "perso:x", stylesheets: ["/api/skins/perso/x/skin.css?v=1"] });
    expect(document.head.lastElementChild?.getAttribute("href")).toBe("/api/skins/perso/x/skin.css?v=1");
  });

  it("feuille en échec : un nouveau lien la retente à la bascule suivante", async () => {
    const elpis = { ...TERMINAL, id: "elpis", dark: false, mode: "light" } as const;
    await applySkin(elpis);
    const echec = document.head.querySelector(`link[href="static/css/skins/elpis/skin.css${V}"]`);
    await applySkin({ ...elpis, palette: "argile" });
    const liens = document.head.querySelectorAll(`link[href="static/css/skins/elpis/skin.css${V}"]`);
    expect(liens).toHaveLength(1);
    expect(liens[0]).not.toBe(echec);
    expect(echec?.isConnected).toBe(false);
  });

  it("withStylesheets : lit une fois les feuilles d'un skin chargées, sans changer d'habillage", async () => {
    document.body.className = "elpis-skin-elpis";
    const lecture = withStylesheets("terminal", () => poses().length);
    charges();
    const lu = await lecture;
    expect(lu).toBe(3);
    expect(document.body.className).toBe("elpis-skin-elpis");
  });

  it("withStylesheets: the tab icon of the skin read is not added", async () => {
    const model = document.getElementById("elpis-habillages") as HTMLTemplateElement;
    model.innerHTML +=
      '<link rel="icon" href="static/css/skins/terminal/icon.svg" data-habillage="terminal">';
    const reading = withStylesheets("terminal", () => null);
    charges();
    await reading;
    expect(document.head.querySelector('link[rel="icon"][data-habillage]')).toBeNull();
  });

  it("script du cœur : écrit les liens du modèle pour le skin gardé", async () => {
    const pose = applySkin(TERMINAL);
    charges();
    await pose;
    const { ecrit } = rejouerScript();
    expect(ecrit.map((h) => /href="([^"]+)"/.exec(h)?.[1])).toEqual([
      "static/css/skins/terminal/polices/jb.woff2",
      `static/css/skins/terminal/polices.css${V}`,
      `static/css/skins/terminal/skin.css${V}`,
    ]);
  });
});

describe("createAppearance : l'habillage gardé tient jusqu'aux réglages", () => {
  async function monter(memoire: object, skin: string) {
    template(memoire);
    const settings = ref({ ...skinSettings(), skin } as unknown as AppSettings);
    const ctx = {
      http: clientSurFetch(async (url: string) =>
        url === "/api/skins"
          ? json({
              skins: [
                { id: "elpis", label: "Elpis", desc: "", builtin: true, sw: [] },
                { id: "emeraude", label: "Émeraude", desc: "", builtin: true, darkBase: true, sw: [] },
              ],
              default: "elpis",
            })
          : null,
      ),
    } as unknown as SettingsContext;
    const a = createAppearance(Vue as unknown as VueApi, settings, ctx, {} as never);
    await nextTick();
    return { a, settings };
  }

  it("base sombre d'un skin pas encore listé, puis liste et réglages identiques : body intouché", async () => {
    const { a, settings } = await monter({ id: "emeraude", m: "light", b: true }, "emeraude");
    expect(document.body.className).toBe("elpis-skin-emeraude elpis-dark-surface");
    const mutations: MutationRecord[] = [];
    const obs = new MutationObserver((m) => mutations.push(...m));
    obs.observe(document.body, { attributes: true });
    await a.loadAppSkins();
    settings.value = { ...settings.value, dark_mode: false, dark_mode_auto: false, skin_palette: "" };
    await nextTick();
    obs.disconnect();
    expect(mutations).toEqual([]);
  });

  it("a skin not listed yet lends no name or mascot of another one", async () => {
    const { a } = await monter({ id: "emeraude", m: "light", b: true }, "emeraude");
    expect(a.currentSkin.value).toMatchObject({ id: "emeraude" });
    expect([a.currentSkin.value.mascot, a.brandName.value]).toEqual([undefined, "Elpis"]);
    await a.loadAppSkins();
    expect(a.currentSkin.value.label).toBe("Émeraude");
  });

  it("a served stylesheet refused before sign-in is asked for again with the list", async () => {
    const url = "/api/skins/brume/skin.css?v=1";
    const { a } = await monter({ id: "brume", m: "light", b: false, f: [url] }, "brume");
    const first = document.head.querySelector(`link[href="${url}"]`)!;
    first.dispatchEvent(new Event("error"));
    await a.loadAppSkins();
    expect(document.head.querySelector(`link[href="${url}"]`)).not.toBe(first);
  });

  it("animations : le choix du compte gouverne la page et reste gardé ; les réglages d'un autre compte le remplacent", async () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    const { settings } = await monter({ id: "elpis", m: "light", b: false }, "elpis");
    expect(reducedMotion()).toBe(true);
    settings.value = { ...settings.value, ui_motion: "full" };
    await nextTick();
    expect(reducedMotion()).toBe(false);
    expect(storedMotionChoice()).toBe("full");
    const autre = { ...settings.value };
    delete autre.ui_motion;
    settings.value = autre;
    await nextTick();
    expect(reducedMotion()).toBe(true);
    expect(storedMotionChoice()).toBe("system");
  });

  it("autre compte : ses réglages remplacent l'habillage gardé", async () => {
    const { settings } = await monter({ id: "emeraude", m: "dark", b: true }, "emeraude");
    settings.value = { ...settings.value, skin: "elpis", dark_mode: false, dark_mode_auto: false };
    await nextTick();
    expect(document.body.className).toBe("elpis-skin-elpis");
    rejouerScript();
    expect(openingSkin()).toMatchObject({ id: "elpis", m: "light", b: false });
  });
});
