// SPDX-License-Identifier: MIT
/** apps/core/src/admin/config-sous-verrou.ts — lire-modifier-écrire de config.json par la console, sous `config.json.lock` (le Python écrivait sans verrou). */
import { estDict, HttpError, lireTextePy, parseJsonNonFinite, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, sousVerrouConfigJson, writeConfigJson } from "@elpis/config";

import { existePy } from "../appearance/skins";

/** config.json read from disk (a bare NaN or Infinity of the Python installer read as that number, for each key to decide); absent or unreadable: `{}`. */
export function lireConfigJson(): Dict {
  try {
    const chemin = config.CONFIG_JSON_PATH;
    if (!existePy(chemin)) return {};
    const donnees = parseJsonNonFinite(lireTextePy(chemin));
    return estDict(donnees) ? donnees : {};
  } catch (e) {
    warnThrottled("[admin] config.json unreadable, using defaults", e);
    return {};
  }
}

/** Config à réécrire : absente = `{}`, illisible = refus (le Python repartait de `{}` et effaçait le reste du fichier). */
function configAReecrire(): Dict {
  const chemin = config.CONFIG_JSON_PATH;
  if (!existePy(chemin)) return {};
  let donnees: unknown;
  try {
    donnees = JSON.parse(lireTextePy(chemin));
  } catch {
    throw new HttpError(500, "config.json est illisible : corrigez-le avant d'enregistrer.");
  }
  return estDict(donnees) ? donnees : {};
}

/** `cfg = read_config_json()` relu sous le verrou, muté, puis `write_config_json(cfg)` ; une exception du mutateur n'écrit rien. */
export async function modifierConfigJson(muter: (cfg: Dict) => void): Promise<void> {
  await sousVerrouConfigJson(() => {
    const cfg = configAReecrire();
    muter(cfg);
    writeConfigJson(cfg);
  });
}
