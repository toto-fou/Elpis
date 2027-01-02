// SPDX-License-Identifier: MIT
/** packages/config/src/config-json.ts — read-modify-write of config.json under `config.json.lock` (elpis.verrou.v1.1), read again from disk. */
import { readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { estDict, isDecodeError, UTF8 } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { avecVerrou, cheminVerrou } from "@elpis/locks";

import { config } from "./instance";
import { writeConfigJson } from "./live";

/** Copy kept before each rewrite by the console (and the assistant): config.json.bak. */
export function cheminCopieConfigJson(chemin: string = config.CONFIG_JSON_PATH): string {
  const nom = basename(chemin);
  const point = nom.lastIndexOf(".");
  return join(dirname(chemin), `${point > 0 ? nom.slice(0, point) : nom}.json.bak`);
}

/** Inter-process exclusion of the read-modify-write of config.json: `config.json.lock` with the elpis.verrou.v1.1 protocol. */
export async function sousVerrouConfigJson<T>(f: () => T | Promise<T>): Promise<T> {
  return avecVerrou(cheminVerrou(config.CONFIG_JSON_PATH), {}, async () => f());
}

/** config.json read again from disk, changed then rewritten (atomically) under the lock; unreadable JSON: `illisible(message)` is thrown. */
export async function mettreAJourConfigJson(
  mutateur: (cfg: Dict) => void,
  illisible: (message: string) => Error,
): Promise<void> {
  await sousVerrouConfigJson(() => {
    const chemin = config.CONFIG_JSON_PATH;
    let disque: unknown = {};
    if (statSync(chemin, { throwIfNoEntry: false }) !== undefined) {
      const texte = UTF8.strict.decode(readFileSync(chemin));
      try {
        disque = JSON.parse(texte);
      } catch (e) {
        if (e instanceof SyntaxError) throw illisible("config.json cannot be read: fix it before saving.");
        throw e;
      }
      if (!estDict(disque)) throw illisible("config.json cannot be read: fix it before saving.");
    }
    mutateur(disque as Dict);
    writeConfigJson(disque as Dict);
  });
}

/** config.json read again from disk (under `sousVerrouConfigJson`): absent = `{}`, unreadable = `null`, not an object = `{}`; `stricte` (log purge): absent, empty, unreadable or not an object = `null`. */
export function lireConfigDisque(stricte = false): Dict | null {
  const chemin = config.CONFIG_JSON_PATH;
  if (statSync(chemin, { throwIfNoEntry: false }) === undefined) return stricte ? null : {};
  let valeur: unknown;
  try {
    const texte = UTF8.strict.decode(readFileSync(chemin));
    if (stricte && !texte.trim()) return null;
    valeur = JSON.parse(stricte ? texte : texte || "{}");
  } catch (e) {
    if (e instanceof SyntaxError || isDecodeError(e)) return null;
    throw e;
  }
  return estDict(valeur) ? valeur : stricte ? null : {};
}

export const CONFIG_ILLISIBLE = "config.json cannot be read: fix it before saving.";
