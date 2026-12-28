// SPDX-License-Identifier: MIT
/** packages/common/src/csv.ts — cellules d'export CSV sûres pour un tableur. */

const DEBUT_FORMULE = /^[=+\-@\t\r]/u;
/** Formula trigger after a separator that a spreadsheet may take for its own (`;` of a French Excel), a tab or a line break, quotes included. */
const FORMULE_INTERNE = /([;\t\r\n]"*)(?=[=+\-@\t\r])/gu;

/** Un texte (ou un objet écrit en JSON) qui commence par = + - @ (ou tabulation, retour), ou en contient un après un séparateur ou un retour, reçoit une apostrophe devant : un tableur ne l'exécute jamais comme formule ; les nombres restent des nombres. */
export function sansFormule(valeur: unknown, texte: string): string {
  if (typeof valeur === "number" || typeof valeur === "bigint" || typeof valeur === "boolean") return texte;
  const t = texte.replace(FORMULE_INTERNE, "$1'");
  return DEBUT_FORMULE.test(t) ? `'${t}` : t;
}
