// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/look-names.ts — names shown for the skins, palettes and mascots shipped with the application, from the catalogue; an imported or personal skin keeps its own. */
import { SHIPPED_SKIN_TEXTS } from "@elpis/contracts";

import { t } from "../platform/i18n";
import type { TextKey } from "../platform/i18n";

interface Texts {
  /** Absent: a proper noun, the same in every language. */
  readonly label?: TextKey;
  readonly desc?: TextKey;
}

interface Named {
  readonly id: string;
  readonly label?: string | null | undefined;
  readonly desc?: string | null | undefined;
}

type Skin = Named & { readonly builtin?: boolean | undefined };

/** By skin and palette id; the empty id is the skin's own colours. */
const PALETTES: ReadonlyMap<string, Texts> = new Map([
  ["elpis/", { label: "content:palettes.gold.label", desc: "content:palettes.gold.desc" }],
  ["elpis/argile", { label: "content:palettes.clay.label", desc: "content:palettes.clay.desc" }],
]);

const MASCOTS: ReadonlyMap<string, TextKey> = new Map([
  ["boite_or", "content:mascots.chest"],
  ["fantome", "content:mascots.ghost"],
  ["flamme", "content:mascots.flame"],
  ["flamme_bleue", "content:mascots.blue_flame"],
]);

/** Mascots of the home page while the server's list is not known, in the order of `mascottes.json`. */
export const SHIPPED_MASCOTS: readonly { id: string; label: string; preview?: boolean }[] = [
  { id: "olivia", label: "Olivia", preview: false },
  { id: "boite_or", label: "" },
  { id: "flamme", label: "" },
  { id: "flamme_bleue", label: "", preview: false },
  { id: "fantome", label: "" },
  { id: "elpis", label: "Elpis" },
];

const skinTexts = (skin: Skin): Texts | undefined =>
  skin.builtin ? SHIPPED_SKIN_TEXTS.get(skin.id) : undefined;
const paletteTexts = (skin: Skin, palette: Named): Texts | undefined =>
  PALETTES.get(`${skin.id}/${palette.id}`);

/** The catalogue's text for what the application ships, otherwise its own. */
const shown = (key: TextKey | undefined, own: string | null | undefined, fallback = ""): string =>
  key ? t(key) : own || fallback;

export const skinLabel = (skin: Skin): string => shown(skinTexts(skin)?.label, skin.label, skin.id);
export const skinDescription = (skin: Skin): string => shown(skinTexts(skin)?.desc, skin.desc);
export const paletteLabel = (skin: Skin, palette: Named): string =>
  shown(paletteTexts(skin, palette)?.label, palette.label, palette.id);
export const paletteDescription = (skin: Skin, palette: Named): string =>
  shown(paletteTexts(skin, palette)?.desc, palette.desc);
export const mascotLabel = (mascot: Named): string => shown(MASCOTS.get(mascot.id), mascot.label, mascot.id);
