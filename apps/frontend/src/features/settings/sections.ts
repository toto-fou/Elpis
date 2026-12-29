// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/sections.ts — settings sub-menus: why a section is locked, the section shown, the section found by a search. */
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { foldText } from "../../utils/pure-utils";
import { railEntry } from "./rail";
import type { RailSection } from "./rail";

/** What the display conditions read (part of the settings domain). */
export interface SectionsContext {
  settingsSections: Record<string, string>;
  settings: {
    enable_editor?: unknown;
    image_ready?: unknown;
    image_enabled?: unknown;
    image_prefs?: unknown;
  };
  features: { voice_stt?: unknown; voice_tts?: unknown };
  mascotsOffered: boolean;
}

/** Why a section is unavailable; `moduleOff`: the account turns it on in Features › Modules. */
interface SectionLock {
  readonly reason: string;
  readonly moduleOff?: boolean;
}

const askAdmin = (): SectionLock => ({ reason: t("settings:locked.ask_admin") });
const needsModule = (name: TextKey): SectionLock => ({
  reason: t("settings:locked.needs_module", { name: t(name) }),
  moduleOff: true,
});

/** Lockable sections by `tab/section`; the others are always available. */
const LOCKS: Readonly<Record<string, (c: SectionsContext) => SectionLock | null>> = {
  "appearance/mascotte": (c) => (c.mascotsOffered ? null : askAdmin()),
  "chat/voix": (c) => (c.features.voice_stt || c.features.voice_tts ? null : askAdmin()),
  "features/images": (c) => {
    if (!c.settings.image_ready) return askAdmin();
    if (c.settings.image_enabled === false) return needsModule("settings:features.modules.images");
    return c.settings.image_prefs ? null : askAdmin();
  },
  "features/editeur": (c) =>
    c.settings.enable_editor ? null : needsModule("settings:features.modules.sandbox"),
};

/** Why this section is unavailable to the account, or null when it is available. */
export function sectionLock(c: SectionsContext, tab: string, id: string): SectionLock | null {
  return LOCKS[`${tab}/${id}`]?.(c) ?? null;
}

/** Section shown: the last one chosen, otherwise the first. */
export function currentSection(c: SectionsContext, tab: string): RailSection | null {
  const list = railEntry(tab)?.sections ?? [];
  return list.find((s) => s.id === c.settingsSections[tab]) ?? list[0] ?? null;
}

/** First section of a tab whose label or keywords, in the interface language, hold the query. */
export function foundSection(tab: string, query: string): string | null {
  const q = foldText(query.trim());
  if (!q) return null;
  const s = railEntry(tab)?.sections?.find((x) => foldText(`${t(x.label)} ${t(x.keywords)}`).includes(q));
  return s?.id ?? null;
}
