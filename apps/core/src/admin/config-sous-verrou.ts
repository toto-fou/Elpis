// SPDX-License-Identifier: MIT
/** apps/core/src/admin/config-sous-verrou.ts — read-modify-write of config.json by the console, under `config.json.lock`. */
import { readFileSync } from "node:fs";

import { estDict, HttpError, parseJsonNonFinite, statIfPresent, UTF8, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, sousVerrouConfigJson, writeConfigJson } from "@elpis/config";

/** config.json read from disk (a bare NaN or Infinity written by the installer is read as that number, for each key to decide); absent or unreadable: `{}`. */
export function lireConfigJson(): Dict {
  try {
    const chemin = config.CONFIG_JSON_PATH;
    if (statIfPresent(chemin) === undefined) return {};
    const donnees = parseJsonNonFinite(UTF8.strict.decode(readFileSync(chemin)));
    return estDict(donnees) ? donnees : {};
  } catch (e) {
    warnThrottled("[admin] config.json unreadable, using defaults", e);
    return {};
  }
}

/** Config to rewrite: absent = `{}`, unreadable = refusal (never restarts from `{}` and erases the rest of the file). */
function configAReecrire(): Dict {
  const chemin = config.CONFIG_JSON_PATH;
  if (statIfPresent(chemin) === undefined) return {};
  let donnees: unknown;
  try {
    donnees = JSON.parse(UTF8.strict.decode(readFileSync(chemin)));
  } catch {
    throw new HttpError(500, "config.json cannot be read: fix it before saving.");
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
