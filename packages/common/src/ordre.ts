// SPDX-License-Identifier: MIT
/** packages/common/src/ordre.ts — the keys JavaScript puts before the others in an object: array indexes. */

const INDEX_TABLEAU = /^(?:0|[1-9][0-9]{0,9})$/;

/** Key that JS orders before the others (array index): the only cause of an ordering difference with an insertion-ordered dict. */
export function estCleEntiere(cle: string): boolean {
  const c = cle.charCodeAt(0);
  return c >= 0x30 && c <= 0x39 && INDEX_TABLEAU.test(cle) && Number(cle) < 4294967295;
}
