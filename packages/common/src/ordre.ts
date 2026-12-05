// SPDX-License-Identifier: MIT
/** packages/common/src/ordre.ts — the keys JavaScript puts before the others in an object: array indexes. */

const INDEX_TABLEAU = /^(?:0|[1-9][0-9]{0,9})$/;

/** Clé que JS range avant les autres (index de tableau) : seule cause d'un écart d'ordre avec un `dict` Python. */
export function estCleEntiere(cle: string): boolean {
  const c = cle.charCodeAt(0);
  return c >= 0x30 && c <= 0x39 && INDEX_TABLEAU.test(cle) && Number(cle) < 4294967295;
}
