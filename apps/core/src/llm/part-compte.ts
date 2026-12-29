// SPDX-License-Identifier: MIT
/** apps/core/src/llm/part-compte.ts — plafond réglé par l'admin : requêtes simultanées au moteur par compte (`llm.max_requests_per_user`, relu à chaud, 0 = sans plafond) ; le surplus attend son tour, les appels interactifs d'abord. */
import { Places, raisonAnnulation } from "@elpis/common";
import { configFile } from "@elpis/config";
import { AsyncLocalStorage } from "node:async_hooks";

interface OptionsPart {
  /** Passe après les appels interactifs du compte (agent en fond, routine). */
  readonly basse?: boolean;
}

const parts = new Map<string, Places>();
const partTenue = new AsyncLocalStorage<string>();

/** Cap in force: 0 (absent, unset, 0 or less) is no cap; a value that does not read caps at 1. */
export function plafondRequetesParCompte(): number {
  return Math.max(0, configFile().llm.max_requests_per_user);
}

const ajuster = (part: Places): void => part.resize(plafondRequetesParCompte() || Infinity);

/** Exécute un appel au moteur dans la part du compte ; un appel imbriqué du même compte reste dans la place déjà tenue. */
export async function avecPartDuCompte<T>(
  compte: string,
  signal: AbortSignal | undefined,
  fn: () => Promise<T>,
  options: OptionsPart = {},
): Promise<T> {
  if (partTenue.getStore() === compte) return fn();
  if (signal?.aborted) throw raisonAnnulation(signal);
  const part = parts.get(compte) ?? new Places();
  parts.set(compte, part);
  if (part.waited === 0) ajuster(part);
  let rendre: (() => void) | undefined;
  try {
    rendre = await part.take({ signal, low: options.basse });
    return await partTenue.run(compte, fn);
  } finally {
    ajuster(part);
    rendre?.();
    if (part.idle && parts.get(compte) === part) parts.delete(compte);
  }
}

/** Tests : appels en cours et en attente du compte. */
export function etatPart(compte: string): { actifs: number; enAttente: number } {
  const part = parts.get(compte);
  return { actifs: part?.inUse ?? 0, enAttente: part?.waited ?? 0 };
}
