// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/vecteurs.ts — reading the Python vectors: `{"$f": repr}` → DecimalJson, `{"$i": text}` → bigint. */
import { readFileSync } from "node:fs";

import { DecimalJson, parseJsonLongInts } from "@elpis/common";

export function detaguer(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(detaguer);
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const cles = Object.keys(o);
    if (cles.length === 1 && cles[0] === "$f")
      return new DecimalJson(Number(String(o["$f"]).replace("inf", "Infinity")));
    if (cles.length === 1 && cles[0] === "$i") return BigInt(String(o["$i"]));
    return Object.fromEntries(cles.map((k) => [k, detaguer(o[k])]));
  }
  return v;
}

/** A TS value comparable with the vector: DecimalJson and bigint tagged again. */
export function taguer(v: unknown): unknown {
  if (v instanceof DecimalJson) return { $f: v.valeur };
  if (typeof v === "bigint") return { $i: v.toString() };
  if (Array.isArray(v)) return v.map(taguer);
  if (v !== null && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, taguer(x)]));
  return v;
}

export function lireVecteurs<T>(nom: string): T {
  return JSON.parse(readFileSync(new URL(`./vecteurs/${nom}.json`, import.meta.url), "utf-8")) as T;
}

/** A recording as plain JSON: an integer beyond 2^53 reads as a `bigint`. */
export function lireEnregistrement<T>(nom: string): T {
  return parseJsonLongInts(readFileSync(new URL(`./vecteurs/${nom}.json`, import.meta.url), "utf-8")) as T;
}
