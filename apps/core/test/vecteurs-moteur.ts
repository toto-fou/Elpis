// SPDX-License-Identifier: MIT
/** apps/core/test/vecteurs-moteur.ts — serves the frozen desktop tests (bureau/) and goes with that zone; nativeJsonSpelling goes with lot F5.3-A. */
import { readFileSync } from "node:fs";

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

const NUMBER = /-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/y;

/** The numbers of a JSON text written as `JSON.stringify` writes them, without parsing it (for a text nested too deep to write back). */
function respelledNumbers(s: string): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s.charAt(i);
    if (c === '"') {
      let j = i + 1;
      while (j < s.length && s.charAt(j) !== '"') j += s.charAt(j) === "\\" ? 2 : 1;
      out += s.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    NUMBER.lastIndex = i;
    const m = c === "-" || (c >= "0" && c <= "9") ? NUMBER.exec(s) : null;
    if (m === null) {
      out += c;
      i++;
      continue;
    }
    out += JSON.stringify(Number(m[0]));
    i = NUMBER.lastIndex;
  }
  return out;
}

/** A JSON object or array text written as `JSON.stringify` writes it, `null` for any other text. */
function respelled(s: string): string | null {
  const t = s.trimStart();
  if (!t.startsWith("{") && !t.startsWith("[")) return null;
  try {
    return JSON.stringify(JSON.parse(s));
  } catch (e) {
    if (e instanceof RangeError) return respelledNumbers(s);
    if (!(e instanceof SyntaxError)) throw e;
    return null;
  }
}

/** Labels that the engine adapters put before a JSON text the model reads. */
const JSON_LABEL = /^(\[(?:appel|résultat) d'outil [^\]]*\][ \n])([\s\S]*)$/u;

/** A recorded value where every text that is a JSON object or array, alone or after a tool label, is spelled as `JSON.stringify` writes it: a row that differs from the code's output only by JSON spelling is compared on parsed values. */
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
