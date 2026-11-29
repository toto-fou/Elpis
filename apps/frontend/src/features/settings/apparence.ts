// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/apparence.ts — apparence du compte : skins serveur, mode sombre (système, clair, sombre), habillage posé sur la page (habillage.ts) et nom de marque du rail. */
import { PREFIXE_PERSO } from "@elpis/contracts";
import { getCurrentScope, onScopeDispose } from "vue";
import type { Ref } from "vue";

import { definirMouvement } from "../../platform/mouvement";
import { corpsJson, estObjet, liste, objet, texte } from "../../utils/lecture-json";
import { rethemerVisuels as rethemerRendus } from "../chat/render/enrichissement";
import { lireMemoire, poserHabillage } from "./habillage";
import type { Habillage, ModeTheme } from "./habillage";
import type { Persistance } from "./persistance";
import {
  configurerSkinsPerso,
  EVT_SKINS_PERSO,
  listerSkinsPerso,
  ouvrirApercuEnregistre,
  supprimerSkinPerso,
} from "./skins-perso";
import type { CtxReglages, ReglagesApp, VueReglages } from "./types";
import { journal } from "../../platform/journal";

export interface PaletteApp {
  id: string;
  label: string;
  desc?: string;
  sw: string[];
}

export interface SkinApp {
  id: string;
  label: string;
  desc: string;
  builtin: boolean;
  sw: string[];
  /** Jeux de couleurs d'une même structure ; le premier est celui par défaut. */
  palettes?: PaletteApp[];
  darkBase?: boolean;
  brand?: { name?: string; [cle: string]: unknown };
  css_url?: string;
  /** Feuille d'éditeur du skin ; absente : éditeur classique. */
  editor_css_url?: string;
  /** Habillage personnel du compte (id `perso:<id>`). */
  perso?: boolean;
  [cle: string]: unknown;
}

const SKINS_REPLI: readonly SkinApp[] = [
  { id: "elpis", label: "Elpis", desc: "", builtin: true, sw: ["#f3efe8", "#fcfbf9", "#b88a3d"] },
  { id: "", label: "Ardoise", desc: "", builtin: true, sw: ["#0f172a", "#f8fafc", "#2563eb"] },
];

export function creerApparence(
  vue: VueReglages,
  settings: Ref<ReglagesApp>,
  ctx: CtxReglages,
  persistance: Persistance,
  feuilleEditeur?: Ref<string>,
) {
  const { computed, ref, watch } = vue;
  const APP_SKINS: Ref<SkinApp[]> = ref(SKINS_REPLI.map((s) => ({ ...s })));
  let skinDefaut = "elpis";

  /** Lit `/api/skins` (skins activés) ; faux si l'appel échoue. */
  async function loadAppSkins(): Promise<boolean> {
    try {
      const r = await ctx.fetchAuth("/api/skins", {}, true);
      if (!r || !r.ok) return false;
      const d = objet(await corpsJson(r));
      const skins = liste(d["skins"]).filter(estObjet);
      if (skins.length) APP_SKINS.value = skins as SkinApp[];
      if (typeof d["default"] === "string") skinDefaut = d["default"];
      return true;
    } catch (err) {
      journal.avertir("[settings] skin list failed", err);
      return false;
    }
  }

  const skinCourant = computed<SkinApp>(() => {
    const id = settings.value.skin || "";
    const liste = APP_SKINS.value;
    return liste.find((k) => k.id === id) || liste[0] || (SKINS_REPLI[0] as SkinApp);
  });

  /** Le nom donné à l'application par l'administrateur l'emporte sur la marque du skin ; « Elpis » et « Assistant » sont les défauts. */
  const nomMarque = computed(() => {
    const nom = settings.value.assistant_name || "Elpis";
    const parDefaut = nom === "Elpis" || nom === "Assistant";
    const marque = skinCourant.value.brand?.name;
    return marque && parDefaut ? marque : nom;
  });

  const prefereSombre = ref(false);
  try {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    prefereSombre.value = !!mq.matches;
    const surChangement = (e: MediaQueryListEvent): void => {
      prefereSombre.value = !!e.matches;
    };
    mq.addEventListener("change", surChangement);
    if (getCurrentScope() !== undefined)
      onScopeDispose(() => mq.removeEventListener("change", surChangement));
  } catch (err) {
    journal.debug("[settings] matchMedia unavailable", err);
  }
  const appDark = computed(() =>
    settings.value.dark_mode_auto ? prefereSombre.value : !!settings.value.dark_mode,
  );
  const themeMode = computed<ModeTheme>(() =>
    settings.value.dark_mode_auto ? "system" : settings.value.dark_mode ? "dark" : "light",
  );

  // Base sombre et feuille d'un skin pas encore listé : celles du dernier habillage posé dans ce navigateur.
  const memoire = lireMemoire();
  const habillage = computed<Habillage>(() => {
    const id = settings.value.skin || "";
    const sk = APP_SKINS.value.find((k) => k.id === id);
    const connu = memoire?.id === id ? memoire : null;
    return {
      id,
      palette: settings.value.skin_palette || "",
      mode: themeMode.value,
      sombre: appDark.value,
      base: sk ? !!sk.darkBase : !!connu?.b,
      feuilles: sk ? (!sk.builtin && sk.css_url ? [sk.css_url] : []) : (connu?.f ?? []),
    };
  });
  watch(
    () => JSON.stringify(habillage.value),
    // Graphiques et diagrammes déjà rendus : re-thème après la bascule.
    () => void poserHabillage(habillage.value).then(() => setTimeout(rethemerRendus, 0)),
    { immediate: true },
  );

  // Animations : le choix du compte gouverne la page (feuilles et code), dès la création.
  watch(() => settings.value.ui_motion, definirMouvement, { immediate: true });

  /** Palette affichée : celle du compte si le skin courant la propose, sinon la première. */
  const paletteCourante = computed<PaletteApp | null>(() => {
    const liste = skinCourant.value.palettes ?? [];
    return liste.find((p) => p.id === (settings.value.skin_palette || "")) ?? liste[0] ?? null;
  });

  /** Change d'habillage : la palette de l'ancien ne le suit pas. */
  function choisirHabillage(id: string): void {
    settings.value.skin = id;
    settings.value.skin_palette = "";
  }

  // Feuille d'éditeur du skin actif, connue seulement quand le skin du compte et la liste le sont.
  if (feuilleEditeur)
    watch(
      () => {
        const id = settings.value.skin;
        return id === undefined ? "" : texte(APP_SKINS.value.find((k) => k.id === id)?.editor_css_url);
      },
      (url) => {
        feuilleEditeur.value = url;
      },
      { immediate: true },
    );

  // ── Habillages personnels : liste du compte, disponibilité (403 = fonction coupée), suppression.
  const persoDispo = ref(false);
  const persoMax = ref(0);
  const skinsInstance = computed(() => APP_SKINS.value.filter((k) => !k.perso));
  const skinsPerso = computed(() => APP_SKINS.value.filter((k) => k.perso));
  // La lecture de la liste n'est pas « douce » : une panne réseau ou une session expirée est déjà annoncée par fetchAuth.
  configurerSkinsPerso((url, init) => ctx.fetchAuth(url, init, !(url === "/api/skins/perso" && !init)));

  async function chargerSkinsPerso(): Promise<void> {
    try {
      const d = await listerSkinsPerso();
      persoDispo.value = d !== null;
      persoMax.value = d?.max ?? 0;
    } catch (err) {
      journal.avertir("[settings] personal skins list failed", err);
      persoDispo.value = false;
      persoMax.value = 0;
      ctx.showToast("Habillages personnels indisponibles : demandez à votre administrateur.", "error");
    }
  }
  /** Retire un habillage du compte après confirmation ; repasse au défaut s'il était actif. */
  async function supprimerHabillage(skin: SkinApp): Promise<void> {
    const ok = await ctx.openConfirm(
      "Supprimer cet habillage ?",
      `« ${skin.label} » sera retiré de votre compte.`,
      true,
    );
    if (!ok) return;
    const actif = settings.value.skin === skin.id;
    if (!(await supprimerSkinPerso(skin.id.slice(PREFIXE_PERSO.length))))
      return ctx.showToast("Suppression impossible", "error");
    if (actif) await setAppSkin(skinDefaut);
    ctx.showToast("Habillage supprimé");
  }
  /** Aperçu d'un habillage enregistré, dans la modale du chat. */
  async function apercuHabillage(skin: SkinApp): Promise<void> {
    if (!(await ouvrirApercuEnregistre(skin))) ctx.showToast("Aperçu impossible", "error");
  }
  /** Import ou suppression : liste rechargée, et skin activé quand l'import le demandait. */
  async function majSkinsPerso(ev: Event): Promise<boolean> {
    await Promise.all([loadAppSkins(), chargerSkinsPerso()]);
    const id = (ev as CustomEvent<{ appliquer?: string }>).detail?.appliquer;
    const applique = !!id && (await setAppSkin(id));
    if (applique) ctx.showToast("Habillage appliqué");
    return applique;
  }
  const surSkinsPerso = (ev: Event): void => {
    const detail = (ev as CustomEvent<{ promesse?: Promise<boolean> }>).detail;
    const p = majSkinsPerso(ev);
    if (detail) detail.promesse = p;
  };
  window.addEventListener(EVT_SKINS_PERSO, surSkinsPerso);
  if (getCurrentScope() !== undefined)
    onScopeDispose(() => window.removeEventListener(EVT_SKINS_PERSO, surSkinsPerso));

  /** Mute seulement : la modale enregistre au clic sur Enregistrer. */
  function applyThemeMode(mode: ModeTheme): void {
    if (mode === "system") {
      settings.value.dark_mode_auto = true;
      return;
    }
    settings.value.dark_mode_auto = false;
    settings.value.dark_mode = mode === "dark";
  }
  async function setThemeMode(mode: string): Promise<boolean> {
    if (mode !== "system" && mode !== "light" && mode !== "dark") return false;
    const prev = { a: settings.value.dark_mode_auto, d: settings.value.dark_mode };
    applyThemeMode(mode);
    return persistance.persistKeys(["dark_mode", "dark_mode_auto"], {
      rollback: () => {
        settings.value.dark_mode_auto = prev.a;
        settings.value.dark_mode = prev.d;
      },
    });
  }
  const toggleThemeMode = (): Promise<boolean> => setThemeMode(appDark.value ? "light" : "dark");
  async function setAppSkin(id: string): Promise<boolean> {
    if (!APP_SKINS.value.some((k) => k.id === id)) return false;
    const prev = settings.value.skin;
    const prevPalette = settings.value.skin_palette;
    settings.value.skin = id;
    if (id !== prev) settings.value.skin_palette = "";
    return persistance.persistKeys(["skin"], {
      rollback: () => {
        settings.value.skin = prev;
        settings.value.skin_palette = prevPalette;
      },
    });
  }

  return {
    APP_SKINS,
    loadAppSkins,
    skinCourant,
    paletteCourante,
    choisirHabillage,
    nomMarque,
    appDark,
    themeMode,
    applyThemeMode,
    setThemeMode,
    toggleThemeMode,
    setAppSkin,
    persoDispo,
    persoMax,
    skinsInstance,
    skinsPerso,
    chargerSkinsPerso,
    supprimerHabillage,
    apercuHabillage,
  };
}
