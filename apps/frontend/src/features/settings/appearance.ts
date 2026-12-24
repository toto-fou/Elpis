// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/appearance.ts — account appearance: server skins, dark mode (system, light, dark), skin applied to the page (skin.ts) and brand name of the rail. */
import { PREFIXE_PERSO } from "@elpis/contracts";
import { getCurrentScope, onScopeDispose } from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import { t } from "../../platform/i18n";
import { setMotion } from "../../platform/motion";
import { isObject, asString } from "../../utils/json-read";
import { rethemeVisuals } from "../chat/render/enrichment";
import { readStoredSkin, applySkin } from "./skin";
import type { AppliedSkin, ModeTheme } from "./skin";
import type { Persistence } from "./persistence";
import {
  configurePersonalSkins,
  PERSONAL_SKINS_EVENT,
  listPersonalSkins,
  openSavedSkinPreview,
  deletePersonalSkin,
} from "./personal-skins";
import type { SettingsContext, AppSettings, VueApi } from "./types";
import { log } from "../../platform/log";

interface PaletteApp {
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
  /** Color sets of one structure; the first one is the default. */
  palettes?: PaletteApp[];
  darkBase?: boolean;
  brand?: { name?: string; [key: string]: unknown };
  css_url?: string;
  /** Editor stylesheet of the skin; absent: classic editor. */
  editor_css_url?: string;
  /** Personal skin of the account (id `perso:<id>`). */
  personal?: boolean;
  [key: string]: unknown;
}

/** List read as before: entries that are not objects are dropped one by one, never the whole list. */
const skinListSchema = z.looseObject({
  skins: z.array(z.unknown()).default([]),
  default: z.unknown().optional(),
});

/** Names of the two built-in skins, shown when the server's list is missing (skin names are data, not translated). */
const FALLBACK_SKIN_NAMES = { elpis: "Elpis", slate: "Ardoise" } as const;
const FALLBACK_SKINS: readonly SkinApp[] = [
  {
    id: "elpis",
    label: FALLBACK_SKIN_NAMES.elpis,
    desc: "",
    builtin: true,
    sw: ["#efe7da", "#f7f1e7", "#b88a3d"],
  },
  {
    id: "",
    label: FALLBACK_SKIN_NAMES.slate,
    desc: "",
    builtin: true,
    sw: ["#0f172a", "#f8fafc", "#2563eb"],
  },
];

export function createAppearance(
  vue: VueApi,
  settings: Ref<AppSettings>,
  ctx: SettingsContext,
  persistence: Persistence,
  editorStylesheet?: Ref<string>,
) {
  const { computed, ref, watch } = vue;
  const APP_SKINS: Ref<SkinApp[]> = ref(FALLBACK_SKINS.map((s) => ({ ...s })));
  let defaultSkin = "elpis";

  /** Reads `/api/skins` (enabled skins); false if the call fails. */
  async function loadAppSkins(): Promise<boolean> {
    const r = await ctx.http.request("/api/skins", {}, { schema: skinListSchema });
    if (r.type !== "ok") return false;
    const skins = r.value.skins.filter(isObject);
    if (skins.length) APP_SKINS.value = skins as SkinApp[];
    if (typeof r.value.default === "string") defaultSkin = r.value.default;
    return true;
  }

  const currentSkin = computed<SkinApp>(() => {
    const id = settings.value.skin || "";
    const list = APP_SKINS.value;
    return list.find((k) => k.id === id) || list[0] || (FALLBACK_SKINS[0] as SkinApp);
  });

  /** The name given to the app by the administrator wins over the skin's brand; « Elpis » and « Assistant » are the defaults. */
  const brandName = computed(() => {
    const name = settings.value.assistant_name || "Elpis";
    const isDefault = name === "Elpis" || name === "Assistant";
    const brand = currentSkin.value.brand?.name;
    return brand && isDefault ? brand : name;
  });

  const prefersDark = ref(false);
  try {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    prefersDark.value = !!mq.matches;
    const onChange = (e: MediaQueryListEvent): void => {
      prefersDark.value = !!e.matches;
    };
    mq.addEventListener("change", onChange);
    if (getCurrentScope() !== undefined) onScopeDispose(() => mq.removeEventListener("change", onChange));
  } catch (err) {
    log.debug("[settings] matchMedia unavailable", err);
  }
  const appDark = computed(() =>
    settings.value.dark_mode_auto ? prefersDark.value : !!settings.value.dark_mode,
  );
  const themeMode = computed<ModeTheme>(() =>
    settings.value.dark_mode_auto ? "system" : settings.value.dark_mode ? "dark" : "light",
  );

  // Dark base and stylesheet of a skin not listed yet: those of the last skin applied in this browser.
  const memory = readStoredSkin();
  const appliedSkin = computed<AppliedSkin>(() => {
    const id = settings.value.skin || "";
    const sk = APP_SKINS.value.find((k) => k.id === id);
    const known = memory?.id === id ? memory : null;
    return {
      id,
      palette: settings.value.skin_palette || "",
      mode: themeMode.value,
      dark: appDark.value,
      base: sk ? !!sk.darkBase : !!known?.b,
      stylesheets: sk ? (!sk.builtin && sk.css_url ? [sk.css_url] : []) : (known?.f ?? []),
    };
  });
  watch(
    () => JSON.stringify(appliedSkin.value),
    // Charts and diagrams already rendered: re-theme after the switch.
    () => void applySkin(appliedSkin.value).then(() => setTimeout(rethemeVisuals, 0)),
    { immediate: true },
  );

  // Animations: the account's choice governs the page (stylesheets and code), from creation.
  watch(() => settings.value.ui_motion, setMotion, { immediate: true });

  /** Displayed palette: the account's if the current skin offers it, otherwise the first. */
  const currentPalette = computed<PaletteApp | null>(() => {
    const list = currentSkin.value.palettes ?? [];
    return list.find((p) => p.id === (settings.value.skin_palette || "")) ?? list[0] ?? null;
  });

  /** Changes the skin: the old skin's palette does not follow. */
  function chooseSkin(id: string): void {
    settings.value.skin = id;
    settings.value.skin_palette = "";
  }

  // Editor stylesheet of the active skin, known only when the account's skin and the list are.
  if (editorStylesheet)
    watch(
      () => {
        const id = settings.value.skin;
        return id === undefined ? "" : asString(APP_SKINS.value.find((k) => k.id === id)?.editor_css_url);
      },
      (url) => {
        editorStylesheet.value = url;
      },
      { immediate: true },
    );

  // ── Personal skins: account list, availability (403 = feature off), deletion.
  const personalAvailable = ref(false);
  const personalMax = ref(0);
  const skinsInstance = computed(() => APP_SKINS.value.filter((k) => !k.personal));
  const personalSkins = computed(() => APP_SKINS.value.filter((k) => k.personal));
  configurePersonalSkins(ctx.http);

  async function loadPersonalSkins(): Promise<void> {
    try {
      const d = await listPersonalSkins();
      personalAvailable.value = d !== null;
      personalMax.value = d?.max ?? 0;
    } catch (err) {
      log.warn("[settings] personal skins list failed", err);
      personalAvailable.value = false;
      personalMax.value = 0;
      ctx.showToast(t("settings:skins.unavailable"), "error");
    }
  }
  /** Removes a skin from the account after confirmation; falls back to the default if it was active. */
  async function deleteSkin(skin: SkinApp): Promise<void> {
    const ok = await ctx.openConfirm(
      t("settings:skins.delete.title"),
      t("settings:skins.delete.message", { name: skin.label }),
      true,
    );
    if (!ok) return;
    const active = settings.value.skin === skin.id;
    if (!(await deletePersonalSkin(skin.id.slice(PREFIXE_PERSO.length))))
      return ctx.showToast(t("settings:skins.delete.failed"), "error");
    if (active) await setAppSkin(defaultSkin);
    ctx.showToast(t("settings:skins.delete.done"));
  }
  /** Preview of a saved skin, in the chat modal. */
  async function previewSkin(skin: SkinApp): Promise<void> {
    if (!(await openSavedSkinPreview(skin))) ctx.showToast(t("settings:skins.preview_failed"), "error");
  }
  /** Import or delete: list reloaded, and skin activated when the import asked for it. */
  async function refreshPersonalSkins(ev: Event): Promise<boolean> {
    await Promise.all([loadAppSkins(), loadPersonalSkins()]);
    const id = (ev as CustomEvent<{ apply?: string }>).detail?.apply;
    const applied = !!id && (await setAppSkin(id));
    if (applied) ctx.showToast(t("settings:skins.applied"));
    return applied;
  }
  const onPersonalSkins = (ev: Event): void => {
    const detail = (ev as CustomEvent<{ outcome?: Promise<boolean> }>).detail;
    const p = refreshPersonalSkins(ev);
    if (detail) detail.outcome = p;
  };
  window.addEventListener(PERSONAL_SKINS_EVENT, onPersonalSkins);
  if (getCurrentScope() !== undefined)
    onScopeDispose(() => window.removeEventListener(PERSONAL_SKINS_EVENT, onPersonalSkins));

  /** Changes the state only: the modal saves on the Save click. */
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
    return persistence.persistKeys(["dark_mode", "dark_mode_auto"], {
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
    return persistence.persistKeys(["skin"], {
      rollback: () => {
        settings.value.skin = prev;
        settings.value.skin_palette = prevPalette;
      },
    });
  }

  return {
    APP_SKINS,
    loadAppSkins,
    currentSkin,
    currentPalette,
    chooseSkin,
    brandName,
    appDark,
    themeMode,
    applyThemeMode,
    setThemeMode,
    toggleThemeMode,
    setAppSkin,
    personalAvailable,
    personalMax,
    skinsInstance,
    personalSkins,
    loadPersonalSkins,
    deleteSkin,
    previewSkin,
  };
}
