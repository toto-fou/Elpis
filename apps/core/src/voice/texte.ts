// SPDX-License-Identifier: MIT
/** apps/core/src/voice/texte.ts — réponse markdown ramenée à un texte prononçable (code et tableaux annoncés, liens, émojis, symboles), coupée à une fin de phrase. */
import { estAlnumPy, longueurPy, prefixePy, rfindPy, stripPy } from "@elpis/common";

export const ANNONCE_CODE = "Bloc de code.";
export const ANNONCE_TABLEAU = "Tableau.";

/** Le double du plafond de `tts.max_chars` : les motifs ci-dessous ne voient jamais plus. */
const ENTREE_MAX = 8000;

type Remplacement = string | ((m: string, g1: string | undefined) => string);

/** `\w`, `\d`, `\s` de Python : lettres, chiffres et `_` ; chiffres décimaux ; blancs de `str.isspace`. */
const W = String.raw`\p{L}\p{N}_`;
const D = String.raw`\p{Nd}`;
const S = String.raw`\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000`;
const S_SANS_NL = S.replace(String.raw`\n`, "");
/** `^` et `$` de Python en mode multiligne : après et avant un `\n` seulement. */
const DEBUT_LIGNE = String.raw`(?<![^\n])`;
const FIN_LIGNE = String.raw`(?![^\n])`;

/** Motif Unicode parcouru en entier comme `re.sub`. */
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
  [motif(`</?[A-Za-z][${W}:-]*(?:[${S}][^<>\\n]{0,200})?/?>`), " "],
  [motif(`${DEBUT_LIGNE}[${S}]{0,3}#{1,6}[${S}]*`), ""],
  [motif(`${DEBUT_LIGNE}[${S}]{0,3}>[${S}]?`), ""],
  [motif(`${DEBUT_LIGNE}[${S}]{0,3}[-*+][${S}]+`), ""],
  [motif(`${DEBUT_LIGNE}[${S}]{0,3}${D}{1,3}[.)][${S}]+`), ""],
  [motif(`${DEBUT_LIGNE}[${S_SANS_NL}]*\\|[-:${S}|]+\\|[${S}]*${FIN_LIGNE}`), " "],
  [motif(`${DEBUT_LIGNE}[${S_SANS_NL}]*\\|[^\\n]*\\|[${S}]*${FIN_LIGNE}`), ` ${ANNONCE_TABLEAU} `],
  [motif("~~([^~]+)~~"), groupe1("")],
  [motif("\\*\\*([^*]+)\\*\\*"), groupe1("")],
  [motif(`(?<![${W}])[*_]([^*_\\n]+)[*_](?![${W}])`), groupe1("")],
  [motif(`${DEBUT_LIGNE}[${S_SANS_NL}]*[-*_]{3,}[${S}]*${FIN_LIGNE}`), " "],
  [motif("\\[\\^[^\\]]*\\]"), " "],
  [motif("[\u{1F000}-\u{1FAFF}☀-➿⌀-⏿⬀-⯿️‍⃣]"), " "],
];

const PRONONCIATION: readonly (readonly [RegExp, Remplacement])[] = [
  [motif(`(${D})[${S}]*°C`), groupe1(" degrés")],
  [motif(`(${D})[${S}]*%`), groupe1(" pour cent")],
  [motif(`(?<=${D})[${S}]*€`), " euros"],
  [motif(`(?<=${D})[${S}]*\\$`), " dollars"],
  [motif(`(?<=[${S}])&(?=[${S}])`), " et "],
  [motif(`(?:(?<![${S}])[${S}]+)?(?:-->|->|=>)[${S}]*`), " vers "],
  [motif("[•▪●▸→←]"), " "],
  [motif(`(?<![${W}@])(?:https?://|www\\.)[^${S}]+`), " lien "],
];

const ANNONCES_REPETEES: readonly (readonly [string, RegExp])[] = [ANNONCE_CODE, ANNONCE_TABLEAU].map((a) => {
  const litteral = a.replaceAll(".", "\\.");
  return [a, motif(`${litteral}(?:[${S}]+${litteral})+`)] as const;
});

const ESPACES = motif(`[${S}]+`);
const PONCTUATION_ORPHELINE = motif(`[${S}]+([,.])`);

function appliquer(texte: string, re: RegExp, r: Remplacement): string {
  re.lastIndex = 0;
  return typeof r === "string" ? texte.replace(re, () => r) : texte.replace(re, r);
}

/** `pour_la_voix` : nettoyage puis, si `maxChars` > 0, coupe à la dernière fin de phrase au-delà du tiers du plafond. */
export function pourLaVoix(texte: string | null | undefined, maxChars = 0): string {
  if (!texte) return "";
  let sortie = prefixePy(texte, ENTREE_MAX);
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
