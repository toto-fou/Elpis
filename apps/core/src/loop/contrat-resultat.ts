// SPDX-License-Identifier: MIT
/** apps/core/src/loop/contrat-resultat.ts — un résultat d'outil dénote-t-il un échec, et de l'outil lui-même ? Source unique (boucle, compression, sous-agents). */
import { estDict, parseStoredJson } from "@elpis/common";
import type { Dict } from "@elpis/common";

let dernier: { texte: string; d: Dict | null } | null = null;

/** Dict d'un résultat, lu en lecture seule ; le dernier est gardé (un résultat est contrôlé 2 à 4 fois de suite). */
function analyser(contenu: unknown): Dict | null {
  if (typeof contenu !== "string") return null;
  if (dernier?.texte === contenu) return dernier.d;
  let valeur: unknown;
  try {
    valeur = parseStoredJson(contenu);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    valeur = null;
  }
  dernier = { texte: contenu, d: estDict(valeur) ? valeur : null };
  return dernier.d;
}

/** A command whose program goes on after this result (started in the background, or detached at its timeout): it gives its `pid`. */
export const programGoesOn = (resultContent: unknown): boolean =>
  typeof analyser(resultContent)?.["pid"] === "number";

/** Échec si `{"ok": false, …}` ou `{"error": …}` seul ; tout autre contenu (texte libre, liste, données) est un succès. */
export function resultIsError(resultContent: unknown): boolean {
  const d = analyser(resultContent);
  if (d === null) return false;
  if (Object.hasOwn(d, "ok") && d["ok"] === false) return true;
  return Object.hasOwn(d, "error") && Object.keys(d).length === 1;
}

/** Échec de l'outil lui-même : une commande exécutée au code de sortie non nul (`returncode` sans `error`) n'en est pas un. */
export function resultIsToolFailure(resultContent: unknown): boolean {
  if (!resultIsError(resultContent)) return false;
  const d = analyser(resultContent);
  if (d === null) return true;
  return !(d["ok"] === false && Object.hasOwn(d, "returncode") && !Object.hasOwn(d, "error"));
}
