// SPDX-License-Identifier: MIT
/** packages/sandbox/src/seuils-disque.ts — seuils de remplissage du bac (section `executors.disk`, harnais N-08) : alerte et refus en pourcentage, défauts, bornes, lecture vivante. */
import { estDict, HttpError, integerFromText } from "@elpis/common";
import { configFile } from "@elpis/config";
import type { ExecutorsSection } from "@elpis/config";

export interface SeuilsDisque {
  readonly warn_pct: number;
  readonly refuse_pct: number;
}

export const DEFAUTS_DISQUE: SeuilsDisque = { warn_pct: 85, refuse_pct: 97 };

/** Bornes du formulaire de la console, reprises par le serveur ; l'alerte reste sous le refus. */
export const BORNES_DISQUE: Readonly<Record<keyof SeuilsDisque, readonly [number, number]>> = {
  warn_pct: [10, 99],
  refuse_pct: [11, 100],
};

const CLES = Object.keys(DEFAUTS_DISQUE) as (keyof SeuilsDisque)[];

/** A threshold as the console sends it: a number (a fraction cut to its integer part) or integer text. */
function wholeNumber(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? Math.trunc(v) : undefined;
  return typeof v === "string" ? integerFromText(v) : undefined;
}

/** Section validée pour config.json : entiers bornés, défaut pour une clé absente, alerte sous le refus ; 400 sinon. */
export function assainirSeuilsDisque(brut: unknown): SeuilsDisque {
  if (!estDict(brut)) throw new HttpError(400, "disk doit être un objet");
  const out: Record<string, number> = {};
  for (const cle of CLES) {
    const v = wholeNumber(Object.hasOwn(brut, cle) ? brut[cle] : DEFAUTS_DISQUE[cle]);
    if (v === undefined) throw new HttpError(400, `disk.${cle} doit être un entier`);
    const [bas, haut] = BORNES_DISQUE[cle];
    if (v < bas || v > haut) throw new HttpError(400, `disk.${cle} doit être entre ${bas} et ${haut}`);
    out[cle] = v;
  }
  if ((out["warn_pct"] ?? 0) >= (out["refuse_pct"] ?? 0))
    throw new HttpError(400, "disk.warn_pct doit être inférieur à disk.refuse_pct");
  return out as unknown as SeuilsDisque;
}

/** Thresholds in force from the section read: a key out of its bounds takes its default; a warning level not below the refusal level, both defaults. */
export function diskThresholdsFrom(disk: ExecutorsSection["disk"]): SeuilsDisque {
  const bounded = (key: keyof SeuilsDisque): number => {
    const [low, high] = BORNES_DISQUE[key];
    return disk[key] < low || disk[key] > high ? DEFAUTS_DISQUE[key] : disk[key];
  };
  const read = { warn_pct: bounded("warn_pct"), refuse_pct: bounded("refuse_pct") };
  return read.warn_pct < read.refuse_pct ? read : DEFAUTS_DISQUE;
}

/** Thresholds in force, read again from the live view of config.json. */
export function seuilsDisque(): SeuilsDisque {
  return diskThresholdsFrom(configFile().executors.disk);
}
