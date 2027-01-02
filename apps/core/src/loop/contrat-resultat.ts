// SPDX-License-Identifier: MIT
/** apps/core/src/loop/contrat-resultat.ts — does a tool result denote a failure, and one of the tool itself? Single source (loop, compression, sub-agents). */
import { estDict, parseStoredJson } from "@elpis/common";
import type { Dict } from "@elpis/common";

let dernier: { texte: string; d: Dict | null } | null = null;

/** A result's dict, read-only; the last one is kept (a result is checked 2 to 4 times in a row). */
export function parsedResult(contenu: unknown): Dict | null {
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
  typeof parsedResult(resultContent)?.["pid"] === "number";

/** Failure if `{"ok": false, …}` or `{"error": …}` alone; any other content (free text, list, data) is a success. */
export function resultIsError(resultContent: unknown): boolean {
  const d = parsedResult(resultContent);
  if (d === null) return false;
  if (Object.hasOwn(d, "ok") && d["ok"] === false) return true;
  return Object.hasOwn(d, "error") && Object.keys(d).length === 1;
}

/** Failure of the tool itself: a command that ran and exited with a non-zero code (`returncode` without `error`) is not one. */
export function resultIsToolFailure(resultContent: unknown): boolean {
  if (!resultIsError(resultContent)) return false;
  const d = parsedResult(resultContent);
  if (d === null) return true;
  return !(d["ok"] === false && Object.hasOwn(d, "returncode") && !Object.hasOwn(d, "error"));
}
