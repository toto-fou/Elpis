// SPDX-License-Identifier: MIT
/** apps/core/src/admin/aides.ts — aides des routes de la console : config.json relue sur disque avant réécriture, audit. */
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { CONFIG_ILLISIBLE, lireConfigDisque } from "@elpis/config";

export const HORS_BORNES = "Parameter out of bounds.";

/** config.json to rewrite: unreadable = 500, never overwritten by an empty config. */
export function lireConfigPourEcrire(): Dict {
  const cfg = lireConfigDisque();
  if (cfg === null) throw new HttpError(500, CONFIG_ILLISIBLE);
  return cfg;
}

export { auditerRequete as auditer } from "../audit-log/auditer";
