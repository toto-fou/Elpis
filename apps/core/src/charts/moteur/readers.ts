// SPDX-License-Identifier: MIT
/** apps/core/src/charts/moteur/readers.ts — how the engine reads one value a model wrote: rows, cell text and identity, numbers, flags, option text, decimal text; each reader names the forms it accepts. */
import { clesOrdonnees, estDict, FlottantPy } from "@elpis/common";
import type { Dict } from "@elpis/common";

/** One row of data: its columns in the order the model wrote them. */
export type Ligne = Map<string, unknown>;

/** A cell of the row, `null` when the column is absent. */
export function lg(r: Ligne, nom: string): unknown {
  return r.get(nom) ?? null;
}

/** An object the model sent or a row of the engine. */
export function estDictOuLigne(v: unknown): v is Dict | Ligne {
  return v instanceof Map || estDict(v);
}

/** The entries of an object the model sent (in the order it wrote them) or of a row. */
export function paires(d: Dict | Ligne): [string, unknown][] {
  if (d instanceof Map) return [...d.entries()];
  return clesOrdonnees(d).map((k): [string, unknown] => [k, d[k]]);
}

/** A JSON number as decoded: an integer, a decimal, a decimal written with a point (`5.0`) or a long integer; booleans and text are not numbers. */
export function numberOf(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (v instanceof FlottantPy) return v.valeur;
  if (typeof v === "bigint") return Number(v);
  return null;
}

/** Text of a scalar: text as written, an integer as its digits, a float as the shortest round-trip text with the one float spelling of the engine's output (`5.0`, `-0.0`, `1e+16`, `1e-05`, `nan`), a boolean as `true` or `false`; `null` and containers give "". */
export function scalarText(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : new FlottantPy(v).toString();
  if (v instanceof FlottantPy) return v.toString();
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "boolean") return v ? "true" : "false";
  return "";
}

/** Text of a cell used as a name, label or category: a scalar as above, a list or an object as its JSON, `null` as "". */
export function cellText(v: unknown): string {
  if (Array.isArray(v) || estDictOuLigne(v))
    return JSON.stringify(v, (_k, x: unknown) =>
      x instanceof FlottantPy ? x.valeur : typeof x === "bigint" ? Number(x) : x,
    );
  return scalarText(v);
}

/** Digits of a decimal written with a point that holds a whole number (`5.0` gives "5"), else `null`. */
export function wholeFloatDigits(v: unknown): string | null {
  return v instanceof FlottantPy && Number.isInteger(v.valeur) ? BigInt(v.valeur).toString() : null;
}

/** Identity of a cell when counting distinct values: numbers by value (`1` and `1.0` are one), text as written, everything else as its text. */
export function cellKey(v: unknown): unknown {
  if (typeof v === "bigint") return v;
  const n = numberOf(v);
  if (n !== null) return n;
  if (typeof v === "string" || typeof v === "boolean" || v === null || v === undefined) return v;
  return cellText(v);
}

/** « Polar Area », « polarArea », « polar-area » → « polar_area » : the text of a cell without accents or case, runs of other characters folded to one `_`. */
export function fold(s: unknown): string {
  const texte = cellText(s).replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  return texte
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^0-9a-zA-Z]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** A yes/no option: a JSON boolean; anything else is no. */
export function flag(v: unknown): boolean {
  return v === true;
}

/** Text of an option (title, subtitle, unit), trimmed: text, or a number as its digits; anything else is empty. */
export function optionText(v: unknown): string {
  return typeof v === "string" || numberOf(v) !== null ? scalarText(v).trim() : "";
}

/** A name given by the model, or the fallback when it gave none (`null`, "", a list or an object). */
export function nameOr(v: unknown, fallback: string): string {
  const t = scalarText(v);
  return t !== "" ? t : fallback;
}
