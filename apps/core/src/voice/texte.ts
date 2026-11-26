// SPDX-License-Identifier: MIT
/** apps/core/src/voice/texte.ts — réponse markdown ramenée à un texte prononçable (code et tableaux annoncés, liens, émojis, symboles), coupée à une fin de phrase. */
import { estAlnumPy, longueurPy, prefixePy, rfindPy, stripPy } from "@elpis/common";

export const ANNONCE_CODE = "Bloc de code.";
export const ANNONCE_TABLEAU = "Tableau.";

/** Le double du plafond de `tts.max_chars` : les motifs ci-dessous ne voient jamais plus. */
const ENTREE_MAX = 8000;

type Remplacement = string | ((m: string, g1: string | undefined) => string);

/** `\w` of Python: letters, digits and `_` of any script (JavaScript's own is ASCII only). */
const W = String.raw`\p{L}\p{N}_`;

/** U+001C..U+001F and U+0085: spaces for Python, not for JavaScript; the vectors (vecteurs/voix.json) pin them as spaces. */
const BLANCS_RARES = new RegExp(
  `[${String.fromCharCode(0x1c)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x85)}]`,
  "gu",
);

/** Unicode pattern, applied to the whole text like `re.sub`. */
function motif(source: string, flags = ""): RegExp {
  return new RegExp(source, `${flags}gu`);
}

const groupe1 = (suffixe: string) => (_m: string, g1: string | undefined) => (g1 ?? "") + suffixe;

const REMPLACEMENTS: readonly (readonly [RegExp, Remplacement])[] = [
  [motif("<think>[\\s\\S]*?</think>", "i"), " "],
  [motif("```[\\s\\S]*?```"), ` ${ANNONCE_CODE} `],
  [motif("```[\\s\\S]*$"), ` ${ANNONCE_CODE} `],
  [motif("~~~[\\s\\S]*?~~~"), ` ${ANNONCE_CODE} `],
  [motif("`([^`]*)`"), groupe1("")],
  [motif("!\\[[^\\]]*\\]\\([^)]*\\)"), " "],
  [motif("\\[([^\\]]*)\\]\\([^)]*\\)"), groupe1("")],
  [motif(`</?[A-Za-z][${W}:-]*(?:\\s[^<>\\n]{0,200})?/?>`), " "],
  [motif("^\\s{0,3}#{1,6}\\s*", "m"), ""],
  [motif("^\\s{0,3}>\\s?", "m"), ""],
  [motif("^\\s{0,3}[-*+]\\s+", "m"), ""],
  [motif("^\\s{0,3}\\p{Nd}{1,3}[.)]\\s+", "m"), ""],
  [motif("^[^\\S\\n]*\\|[-:\\s|]+\\|\\s*$", "m"), " "],
  [motif("^[^\\S\\n]*\\|.*\\|\\s*$", "m"), ` ${ANNONCE_TABLEAU} `],
  [motif("~~([^~]+)~~"), groupe1("")],
  [motif("\\*\\*([^*]+)\\*\\*"), groupe1("")],
  [motif(`(?<![${W}])[*_]([^*_\\n]+)[*_](?![${W}])`), groupe1("")],
  [motif("^[^\\S\\n]*[-*_]{3,}\\s*$", "m"), " "],
  [motif("\\[\\^[^\\]]*\\]"), " "],
  [motif("[\u{1F000}-\u{1FAFF}☀-➿⌀-⏿⬀-⯿️‍⃣]"), " "],
];

const PRONONCIATION: readonly (readonly [RegExp, Remplacement])[] = [
  [motif("(\\p{Nd})\\s*°C"), groupe1(" degrés")],
  [motif("(\\p{Nd})\\s*%"), groupe1(" pour cent")],
  [motif("(?<=\\p{Nd})\\s*€"), " euros"],
  [motif("(?<=\\p{Nd})\\s*\\$"), " dollars"],
  [motif("(?<=\\s)&(?=\\s)"), " et "],
  [motif("(?:(?<!\\s)\\s+)?(?:-->|->|=>)\\s*"), " vers "],
  [motif("[•▪●▸→←]"), " "],
  [motif(`(?<![${W}@])(?:https?://|www\\.)\\S+`), " lien "],
];

const ANNONCES_REPETEES: readonly (readonly [string, RegExp])[] = [ANNONCE_CODE, ANNONCE_TABLEAU].map((a) => {
  const litteral = a.replaceAll(".", "\\.");
  return [a, motif(`${litteral}(?:\\s+${litteral})+`)] as const;
});

const ESPACES = motif("\\s+");
const PONCTUATION_ORPHELINE = motif("\\s+([,.])");

function appliquer(texte: string, re: RegExp, r: Remplacement): string {
  re.lastIndex = 0;
  return typeof r === "string" ? texte.replace(re, () => r) : texte.replace(re, r);
}

/** `pour_la_voix` : nettoyage puis, si `maxChars` > 0, coupe à la dernière fin de phrase au-delà du tiers du plafond. */
export function pourLaVoix(texte: string | null | undefined, maxChars = 0): string {
  if (!texte) return "";
  let sortie = prefixePy(texte, ENTREE_MAX).replace(BLANCS_RARES, " ");
  for (const [re, r] of REMPLACEMENTS) sortie = appliquer(sortie, re, r);
  for (const [re, r] of PRONONCIATION) sortie = appliquer(sortie, re, r);
  for (const [annonce, re] of ANNONCES_REPETEES) sortie = appliquer(sortie, re, annonce);
  sortie = appliquer(sortie, ESPACES, " ");
  sortie = stripPy(appliquer(sortie, PONCTUATION_ORPHELINE, groupe1("")));
  if (maxChars && longueurPy(sortie) > maxChars) {
    const tronque = prefixePy(sortie, maxChars);
    const coupe = Math.max(rfindPy(tronque, ". "), rfindPy(tronque, "! "), rfindPy(tronque, "? "));
    sortie = stripPy(coupe > Math.floor(maxChars / 3) ? prefixePy(tronque, coupe + 1) : tronque);
  }
  return sortie;
}

/** Reste-t-il à dire : au moins deux caractères dont un alphanumérique. */
export function estPrononcable(texte: string | null | undefined): boolean {
  const nu = stripPy(texte ?? "");
  if (longueurPy(nu) < 2) return false;
  for (const c of nu) if (estAlnumPy(c)) return true;
  return false;
}
