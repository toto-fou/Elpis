// SPDX-License-Identifier: MIT
/** apps/core/test/memory/aides-astral.ts — retired vector cases: the Python vectors count code points, the memory limits now count UTF-16 units. */

/** True when the value (as JSON) holds a character outside the BMP: the only inputs whose counts differ between the two units. */
export function astral(valeur: unknown): boolean {
  return /[\u{10000}-\u{10FFFF}]/u.test(JSON.stringify(valeur));
}

/** A tool result without its size counters (`chars`, `usage_pct`, the usage text, `(Nc)` of an entry line), for the steps whose store holds an astral entry. */
export function sansCompteurs(valeur: unknown): unknown {
  if (typeof valeur === "string")
    return valeur.replace(/\(\d+c\)/gu, "(Nc)").replace(/[\d.]+% · \d+\/(\d+)/gu, "N% · N/$1");
  if (Array.isArray(valeur)) return valeur.map(sansCompteurs);
  if (valeur !== null && typeof valeur === "object")
    return Object.fromEntries(
      Object.entries(valeur).map(([k, v]) => [k, k === "chars" || k === "usage_pct" ? 0 : sansCompteurs(v)]),
    );
  return valeur;
}
