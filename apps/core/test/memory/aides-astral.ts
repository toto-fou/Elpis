// SPDX-License-Identifier: MIT
/** apps/core/test/memory/aides-astral.ts — masks the size counters that differ between the Python vectors (code points) and the memory limits (UTF-16 units). */

/** A tool result without its size counters (`chars`, `usage_pct`, the usage text, `(Nc)` of an entry line), for the steps whose store holds an astral entry. */
export function sansCompteurs(valeur: unknown): unknown {
  if (typeof valeur === "string")
    return valeur
      .replace(/\(\d+c\)/gu, "(Nc)")
      .replace(/[\d.]+% · \d+\/(\d+)/gu, "N% · N/$1")
      .replace(/\(\d+\/(\d+) chars · [\d.]+%\)/gu, "(N/$1 chars · N%)")
      .replace(/\(\d+\/(\d+) chars\)/gu, "(N/$1 chars)");
  if (Array.isArray(valeur)) return valeur.map(sansCompteurs);
  if (valeur !== null && typeof valeur === "object")
    return Object.fromEntries(
      Object.entries(valeur).map(([k, v]) => [k, k === "chars" || k === "usage_pct" ? 0 : sansCompteurs(v)]),
    );
  return valeur;
}
