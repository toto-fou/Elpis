// SPDX-License-Identifier: MIT
/** apps/core/src/events/cron.ts — `_cron_matches` : expression à 5 champs comparée à l'heure locale (lundi = 1 … dimanche = 7). */
import { estBlancPy, integerFromText, warnThrottled } from "@elpis/common";

/** `str.split()` sans séparateur : découpe sur les blancs de Python, sans morceau vide. */
function decouperPy(texte: string): string[] {
  const parties: string[] = [];
  let courant = "";
  for (const c of texte) {
    if (!estBlancPy(c.codePointAt(0) ?? 0)) {
      courant += c;
      continue;
    }
    if (courant !== "") parties.push(courant);
    courant = "";
  }
  if (courant !== "") parties.push(courant);
  return parties;
}

/** A field number: ASCII digits with an optional sign; anything else is `null`, with one throttled warning (never the text). */
function fieldNumber(text: string): number | null {
  const n = integerFromText(text, { trim: false, unbounded: true });
  if (n !== undefined) return n;
  warnThrottled(
    "[events] routine cron_expr",
    new Error("a field does not read as a number: the routine never fires"),
  );
  return null;
}

function champCorrespond(motif: string, valeur: number): boolean {
  if (motif === "*") return true;
  if (motif.includes("/")) {
    const pas = fieldNumber(motif.split("/")[1] ?? "");
    return pas !== null && pas !== 0 && valeur % pas === 0;
  }
  if (motif.includes("-")) {
    const bornes = motif.split("-");
    if (bornes.length !== 2) return false;
    const [low, high] = [fieldNumber(bornes[0] ?? ""), fieldNumber(bornes[1] ?? "")];
    return low !== null && high !== null && low <= valeur && valeur <= high;
  }
  if (motif.includes(",")) {
    const numbers = motif.split(",").map(fieldNumber);
    return !numbers.includes(null) && numbers.includes(valeur);
  }
  return fieldNumber(motif) === valeur;
}

/** A field that does not read (not a number, a zero step, a malformed range) never matches; the text comes from a stored routine's `cron_expr`. */
export function cronMatches(expr: string, maintenant: Date): boolean {
  const parties = decouperPy(expr);
  if (parties.length !== 5) return false;
  const valeurs = [
    maintenant.getMinutes(),
    maintenant.getHours(),
    maintenant.getDate(),
    maintenant.getMonth() + 1,
    ((maintenant.getDay() + 6) % 7) + 1,
  ];
  for (let i = 0; i < 5; i++) {
    if (!champCorrespond(parties[i] as string, valeurs[i] as number)) return false;
  }
  return true;
}
