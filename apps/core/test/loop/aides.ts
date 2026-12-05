// SPDX-License-Identifier: MIT
/** apps/core/test/loop/aides.ts — sorties résumées des enregistrements de la boucle (valeur en clair ou empreinte de sa forme JSON), texte déplié. */
import { createHash } from "node:crypto";
import { expect } from "vitest";

export type Summary = { value: unknown } | { digest: string; length: number };

/** The value itself when its JSON form is short, else the length of that form and the first 16 hex digits of its SHA-256. */
export function compareSummary(obtained: unknown, expected: Summary, context: string): void {
  if ("value" in expected) {
    expect(obtained, context).toEqual(expected.value);
    return;
  }
  const form = JSON.stringify(obtained);
  expect(form.length, context).toBe(expected.length);
  expect(createHash("sha256").update(form, "utf8").digest("hex").slice(0, 16), context).toBe(expected.digest);
}

/** `{"$rep": [c, n]}` des générateurs (chaîne d'un seul caractère répété) → la chaîne, récursivement. */
export function deplier(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(deplier);
  if (typeof v === "object" && v !== null) {
    const o = v as Record<string, unknown>;
    const rep = o["$rep"];
    if (Object.keys(o).length === 1 && Array.isArray(rep)) return String(rep[0]).repeat(Number(rep[1]));
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, deplier(x)]));
  }
  return v;
}

/** Every string inside a vector value (nested arrays and objects). */
function textsOf(x: unknown): string[] {
  if (typeof x === "string") return [x];
  if (Array.isArray(x)) return x.flatMap(textsOf);
  if (typeof x === "object" && x !== null) return Object.values(x).flatMap(textsOf);
  return [];
}

/** True when a vector value holds U+001C..U+001F, U+0085 (stripped by Python only) or U+FEFF (stripped by JavaScript only): the recorded strip result is Python's. */
export function hasStripDifference(x: unknown): boolean {
  return textsOf(x).some((t) =>
    Array.from(t).some((c) => {
      const k = c.codePointAt(0) ?? 0;
      return (k >= 0x1c && k <= 0x1f) || k === 0x85 || k === 0xfeff;
    }),
  );
}
