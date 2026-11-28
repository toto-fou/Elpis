// SPDX-License-Identifier: MIT
/** apps/core/test/vecteurs-moteur.ts — lecture des vecteurs Python du moteur : flottants non finis, erreurs et appels. */
import { readFileSync } from "node:fs";
import { expect } from "vitest";

import type { ErreurPython } from "@elpis/common";

export function lireVecteurs<T>(nom: string): T {
  return JSON.parse(readFileSync(new URL(`./vecteurs/${nom}.json`, import.meta.url), "utf-8")) as T;
}

/** `{"$flottant": "nan" | "inf" | "-inf"}` (JSON n'a pas ces valeurs) rendu en nombre, récursivement. */
export function decoder(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decoder);
  if (typeof v === "object" && v !== null) {
    const o = v as Record<string, unknown>;
    if (Object.keys(o).length === 1 && typeof o["$flottant"] === "string") {
      return { nan: Number.NaN, inf: Infinity, "-inf": -Infinity }[o["$flottant"]];
    }
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decoder(x)]));
  }
  return v;
}

/** Classe Python → `type` d'`ErreurPython` (UnicodeEncodeError est une ValueError). */
const TYPES: Readonly<Record<string, string>> = {
  ValueError: "ValueError",
  UnicodeEncodeError: "ValueError",
  TypeError: "TypeError",
  OverflowError: "OverflowError",
  AttributeError: "AttributeError",
};

/** Role errors that stand for a Python ValueError in the recorded vectors. */
const ROLES_VALUE_ERROR: ReadonlySet<string> = new Set([
  "ErreurDecodage",
  "Utf8EncodeError",
  "UnresolvablePathError",
]);

/** The recorded category of a thrown error: the `type` of an `ErreurPython`, `ValueError` for the role errors above. */
function categorie(e: unknown): unknown {
  if (e instanceof Error && ROLES_VALUE_ERROR.has(e.name)) return "ValueError";
  return (e as ErreurPython).type;
}

export type Attendu = { valeur: unknown } | { erreur: string };

/** Rejoue `f` et compare à `{valeur}` ou `{erreur}` du vecteur Python (le `type` suffit : un import neuf recrée la classe). */
export function rejouer(f: () => unknown, attendu: Attendu, contexte: string): void {
  if ("erreur" in attendu) {
    let levee: unknown = null;
    try {
      f();
    } catch (e) {
      levee = e;
    }
    expect(levee, contexte).toBeInstanceOf(Error);
    expect(categorie(levee), contexte).toBe(TYPES[attendu.erreur] ?? attendu.erreur);
    return;
  }
  expect(f(), contexte).toEqual(decoder(attendu.valeur));
}

/** True when the value (as JSON) holds a character outside the BMP: the only inputs whose counts differ between code points (Python vectors) and UTF-16 units. */
export function astral(valeur: unknown): boolean {
  return /[\u{10000}-\u{10FFFF}]/u.test(JSON.stringify(valeur));
}

/** A JSON object or array text written as `JSON.stringify` writes it, `null` for any other text. */
function respelled(s: string): string | null {
  const t = s.trimStart();
  if (!t.startsWith("{") && !t.startsWith("[")) return null;
  try {
    return JSON.stringify(JSON.parse(s));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return null;
  }
}

/** Labels that the engine adapters put before a JSON text the model reads. */
const JSON_LABEL = /^(\[(?:appel|résultat) d'outil [^\]]*\][ \n])([\s\S]*)$/u;

/** A recorded value where every text that is a JSON object or array, alone or after a tool label, is spelled as `JSON.stringify` writes it: a row that differs from today's output only by JSON spelling is compared on parsed values. */
export function nativeJsonSpelling(v: unknown): unknown {
  if (typeof v === "string") {
    const m = JSON_LABEL.exec(v);
    if (m !== null) return (m[1] ?? "") + (respelled(m[2] ?? "") ?? m[2] ?? "");
    return respelled(v) ?? v;
  }
  if (Array.isArray(v)) return v.map(nativeJsonSpelling);
  if (typeof v === "object" && v !== null)
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, nativeJsonSpelling(x)]));
  return v;
}
