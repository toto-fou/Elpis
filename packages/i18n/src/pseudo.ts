// SPDX-License-Identifier: MIT
/** packages/i18n/src/pseudo.ts — test pseudo-language: accented letters, brackets and text a third longer; parameters, slots and tags kept as they are. */

const SOURCE = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const TARGET = "áƀçðéƒĝĥíĵķĺɱñóþǫŕšţúṽŵẋýžÁƁÇÐÉƑĜĤÍĴĶĹṀÑÓÞǪŔŠŢÚṼŴẊÝŽ";
const LETTERS = new Map([...SOURCE].map((c, i) => [c, [...TARGET][i] ?? c]));

/** `{{param}}`, `$t(...)`, `{slot}` and `<tag>`: left as they are; no class crosses its own opening mark, so the scan stays linear. */
const KEPT = /(\{\{[^{}]*\}\}|\$t\([^()]*\)|\{[a-z0-9-]+\}|<[^<>]*>)/giu;

/** Opening and closing marks of a pseudo text: a visible text without them was not translated. */
export const PSEUDO_OPEN = "[";
export const PSEUDO_CLOSE = "]";

export function pseudoText(text: string): string {
  let letters = 0;
  const body = text
    .split(KEPT)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      return [...part]
        .map((c) => {
          const r = LETTERS.get(c);
          if (r) letters += 1;
          return r ?? c;
        })
        .join("");
    })
    .join("");
  return `${PSEUDO_OPEN}${body}${"~".repeat(Math.ceil(letters / 3))}${PSEUDO_CLOSE}`;
}

/** Copy of a catalogue with every text turned into the pseudo-language. */
export function pseudoCatalogue(catalogue: unknown): unknown {
  if (typeof catalogue === "string") return pseudoText(catalogue);
  if (catalogue === null || typeof catalogue !== "object" || Array.isArray(catalogue)) return catalogue;
  return Object.fromEntries(Object.entries(catalogue).map(([k, v]) => [k, pseudoCatalogue(v)]));
}
