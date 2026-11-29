// SPDX-License-Identifier: MIT
/** packages/common/src/comparaisons.ts — Python's `==` on JSON values (`1 == 1.0 == True`). */
import { estDict } from "./dict";
import { FlottantPy } from "./json";

function nombrePy(v: unknown): number | bigint | null {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof FlottantPy) return v.valeur;
  if (typeof v === "number" || typeof v === "bigint") return v;
  return null;
}

/** `a == b` de Python sur des valeurs JSON (`1 == 1.0 == True`). */
export function egalPy(a: unknown, b: unknown): boolean {
  const na = nombrePy(a);
  const nb = nombrePy(b);
  if (na !== null || nb !== null) {
    if (na === null || nb === null || Number.isNaN(na) || Number.isNaN(nb)) return false;
    return !(na < nb) && !(na > nb);
  }
  if (typeof a === "string" || typeof b === "string") return a === b;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => egalPy(x, b[i]));
  }
  if (estDict(a) && estDict(b)) {
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => Object.hasOwn(b, k) && egalPy(a[k], b[k]));
  }
  return false;
}
