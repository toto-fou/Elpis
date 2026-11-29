// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/sections.ts — settings sub-menus: why a section is locked, the section shown, the section found by a search. */
import { entreeRail, sansAccent } from "./rail";
import type { SectionRail } from "./rail";

/** Ce que lisent les conditions d'affichage (une partie du domaine des réglages). */
export interface ContexteSections {
  settingsSections: Record<string, string>;
  settings: {
    enable_editor?: unknown;
    image_ready?: unknown;
    image_enabled?: unknown;
    image_prefs?: unknown;
  };
  features: { voice_stt?: unknown; voice_tts?: unknown };
  mascottesOffertes: boolean;
}

/** Why a section is unavailable; `moduleOff`: the account turns it on in Fonctionnalités › Modules. */
export interface SectionLock {
  readonly reason: string;
  readonly moduleOff?: boolean;
}

const ASK_ADMIN: SectionLock = { reason: "Non disponible : demandez à votre administrateur." };
const needsModule = (name: string): SectionLock => ({
  reason: `Activez le module ${name} pour accéder à ces réglages.`,
  moduleOff: true,
});

/** Lockable sections by `tab/section`; the others are always available. */
const LOCKS: Readonly<Record<string, (c: ContexteSections) => SectionLock | null>> = {
  "appearance/mascotte": (c) => (c.mascottesOffertes ? null : ASK_ADMIN),
  "chat/voix": (c) => (c.features.voice_stt || c.features.voice_tts ? null : ASK_ADMIN),
  "features/images": (c) => {
    if (!c.settings.image_ready) return ASK_ADMIN;
    if (c.settings.image_enabled === false) return needsModule("Images");
    return c.settings.image_prefs ? null : ASK_ADMIN;
  },
  "features/editeur": (c) => (c.settings.enable_editor ? null : needsModule("Sandbox")),
};

/** Why this section is unavailable to the account, or null when it is available. */
export function sectionLock(c: ContexteSections, tab: string, id: string): SectionLock | null {
  return LOCKS[`${tab}/${id}`]?.(c) ?? null;
}

/** Section shown: the last one chosen, otherwise the first. */
export function sectionCourante(c: ContexteSections, onglet: string): SectionRail | null {
  const liste = entreeRail(onglet)?.sections ?? [];
  return liste.find((s) => s.id === c.settingsSections[onglet]) ?? liste[0] ?? null;
}

/** Première section d'un onglet dont le libellé ou les mots-clés contiennent la requête. */
export function sectionTrouvee(onglet: string, requete: string): string | null {
  const q = sansAccent(requete.trim());
  if (!q) return null;
  const s = entreeRail(onglet)?.sections?.find((x) => sansAccent(`${x.libelle} ${x.mots}`).includes(q));
  return s?.id ?? null;
}
