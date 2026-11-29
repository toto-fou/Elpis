// SPDX-License-Identifier: MIT
/** apps/core/src/admin/aides.ts — aides des routes de la console : config.json relue sur disque avant réécriture, audit. */
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { CONFIG_ILLISIBLE, lireConfigDisque } from "@elpis/config";

export const HORS_BORNES = "Paramètre hors bornes.";

/** config.json à réécrire : illisible = 500, jamais écrasé par une config vide (le Python le remplaçait). */
export function lireConfigPourEcrire(): Dict {
  const cfg = lireConfigDisque();
  if (cfg === null) throw new HttpError(500, CONFIG_ILLISIBLE);
  return cfg;
}

export { auditerRequete as auditer } from "../audit-log/auditer";
