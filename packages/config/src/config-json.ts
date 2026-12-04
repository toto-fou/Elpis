// SPDX-License-Identifier: MIT
/** packages/config/src/config-json.ts — lire-modifier-écrire de config.json sous `config.json.lock` (elpis.verrou.v1.1), relecture sur disque. */
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { avecVerrou, cheminVerrou } from "@elpis/locks";

import { isDecodeError, STRICT_UTF8 } from "./brut";
import { config } from "./instance";
import { writeConfigJson } from "./vivant";

/** Copie gardée avant chaque réécriture par la console (et l'assistant) : `Path.with_suffix(".json.bak")`, soit config.json.bak. */
export function cheminCopieConfigJson(chemin: string = config.CONFIG_JSON_PATH): string {
  const nom = basename(chemin);
  const point = nom.lastIndexOf(".");
  return join(dirname(chemin), `${point > 0 ? nom.slice(0, point) : nom}.json.bak`);
}

/** Exclusion inter-process du lire-modifier-écrire de config.json : `config.json.lock` au protocole elpis.verrou.v1.1. */
export async function sousVerrouConfigJson<T>(f: () => T | Promise<T>): Promise<T> {
  return avecVerrou(cheminVerrou(config.CONFIG_JSON_PATH), {}, async () => f());
}

/** `_update_config` : config.json relu sur disque, modifié puis réécrit (atomique) sous le verrou ; JSON illisible : `illisible(message)` levée. */
export async function mettreAJourConfigJson(
  mutateur: (cfg: Dict) => void,
  illisible: (message: string) => Error,
): Promise<void> {
  await sousVerrouConfigJson(() => {
    const chemin = config.CONFIG_JSON_PATH;
    let disque: unknown = {};
    if (statSync(chemin, { throwIfNoEntry: false }) !== undefined) {
      const texte = STRICT_UTF8.decode(readFileSync(chemin)) || "{}";
      try {
        disque = JSON.parse(texte);
      } catch (e) {
        if (e instanceof SyntaxError)
          throw illisible("config.json est illisible : corrigez-le avant d'enregistrer.");
        throw e;
      }
      if (!estDict(disque)) disque = {};
    }
    mutateur(disque as Dict);
    writeConfigJson(disque as Dict);
  });
}

/** config.json relu sur disque (sous `sousVerrouConfigJson`) : absent = `{}`, illisible = `null`, autre qu'un objet = `{}` ; `stricte` (purge du journal) : absent, vide, illisible ou autre qu'un objet = `null`. */
export function lireConfigDisque(stricte = false): Dict | null {
  const chemin = config.CONFIG_JSON_PATH;
  if (statSync(chemin, { throwIfNoEntry: false }) === undefined) return stricte ? null : {};
  let valeur: unknown;
  try {
    const texte = STRICT_UTF8.decode(readFileSync(chemin));
    if (stricte && !texte.trim()) return null;
    valeur = JSON.parse(stricte ? texte : texte || "{}");
  } catch (e) {
    if (e instanceof SyntaxError || isDecodeError(e)) return null;
    throw e;
  }
  return estDict(valeur) ? valeur : stricte ? null : {};
}

export const CONFIG_ILLISIBLE = "config.json est illisible : corrigez-le avant d'enregistrer.";
