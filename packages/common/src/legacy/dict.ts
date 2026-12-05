// SPDX-License-Identifier: MIT
/** packages/common/src/legacy/dict.ts — Python's dict, iteration and text helpers on JSON values, throwing where Python throws. */
import { estDict } from "../dict";
import type { Dict } from "../dict";
import { FlottantPy } from "./json";
import { clesOrdonnees, noterCleAjoutee } from "./ordre";
import { ErreurPython, strPy, veritePy } from "./python";

/** `type(v).__name__` d'une valeur JSON. */
export function nomTypePy(v: unknown): string {
  if (v === null || v === undefined) return "NoneType";
  if (Array.isArray(v)) return "list";
  if (typeof v === "string") return "str";
  if (typeof v === "boolean") return "bool";
  if (v instanceof FlottantPy) return "float";
  if (typeof v === "number") return Number.isInteger(v) ? "int" : "float";
  if (typeof v === "bigint") return "int";
  return estDict(v) ? "dict" : typeof v;
}

/** `d.get(cle, defaut)` : une clé présente rend sa valeur même nulle ; hors dict, AttributeError. */
export function getPy(d: unknown, cle: string, defaut: unknown = null): unknown {
  if (!estDict(d))
    throw new ErreurPython("AttributeError", `'${nomTypePy(d)}' object has no attribute 'get'`);
  return Object.hasOwn(d, cle) ? d[cle] : defaut;
}

/** `d.get(cle, defaut)` toléré hors dict : le défaut. */
export function getOu(d: unknown, cle: string, defaut: unknown): unknown {
  return estDict(d) && Object.hasOwn(d, cle) ? d[cle] : defaut;
}

/** `d.get(cle)` sans clé héritée ; `undefined` si absente ou hors dict. */
export function lire(d: unknown, cle: string): unknown {
  return getOu(d, cle, undefined);
}

/** `d[cle] = valeur` : `__proto__` ou `constructor` restent des clés ordinaires, une clé nouvelle prend la dernière place. */
export function poserCle(d: object, cle: string, valeur: unknown): void {
  noterCleAjoutee(d, cle);
  Object.defineProperty(d, cle, { value: valeur, writable: true, enumerable: true, configurable: true });
}

/** `v or defaut`. */
export function ouPy(v: unknown, defaut: unknown): unknown {
  return veritePy(v) ? v : defaut;
}

/** Une méthode de dict appelée sur autre chose lève, comme en Python (AttributeError). */
export function exigerDict(v: unknown): Dict {
  if (estDict(v)) return v;
  throw new ErreurPython("AttributeError", `'${nomTypePy(v)}' object has no attribute 'get'`);
}

/** Copie en dict ordinaire d'un objet de clés textuelles. */
export function copieDict(d: Dict): Dict {
  const out: Dict = {};
  for (const k of clesOrdonnees(d)) poserCle(out, k, d[k]);
  return out;
}

/** `str(v or defaut)`. */
export function texteOu(v: unknown, defaut: string): string {
  return strPy(veritePy(v) ? v : defaut);
}

/** Éléments d'un itérable Python (texte = points de code, dict, Set et Map = clés) ; `null` s'il ne s'itère pas. */
export function iterPy(v: unknown): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return Array.from(v);
  if (v instanceof Set || v instanceof Map) return [...v.keys()];
  return estDict(v) ? [...clesOrdonnees(v)] : null;
}

/** `for x in v` : comme `iterPy`, TypeError s'il ne s'itère pas. */
export function iterExige(v: unknown): unknown[] {
  const elements = iterPy(v);
  if (elements === null) throw new ErreurPython("TypeError", `'${nomTypePy(v)}' object is not iterable`);
  return elements;
}

/** Objet sans prototype : `__proto__`, `constructor` ou `valueOf` venus d'un corps y restent des clés ordinaires. */
export function objetNu(): Record<string, unknown> {
  return Object.create(null) as Record<string, unknown>;
}
