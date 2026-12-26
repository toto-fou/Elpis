// SPDX-License-Identifier: MIT
/** apps/core/src/voice/texte.ts — Markdown answer turned into a text to read aloud (code and tables announced, links, emoji, symbols), cut at the end of a sentence. */
import { safeSlice } from "@elpis/common";

import { t } from "../language";

const codeBlock = (): string => ` ${t("server:speech.code_block")} `;
const table = (): string => ` ${t("server:speech.table")} `;

/** Twice the cap of `tts.max_chars`: the patterns below never see more. */
const ENTREE_MAX = 8000;

type Remplacement = string | ((m: string, g1: string | undefined) => string);

/** Unicode `\w`: letters, digits and `_` of any script (JavaScript's own is ASCII only). */
const W = String.raw`\p{L}\p{N}_`;

/** Unicode pattern, applied to the whole text like `re.sub`. */
function motif(source: string, flags = ""): RegExp {
  return new RegExp(source, `${flags}gu`);
}

const groupe1 =
  (suffix = (): string => "") =>
  (_m: string, g1: string | undefined) =>
    (g1 ?? "") + suffix();

const REMPLACEMENTS: readonly (readonly [RegExp, Remplacement])[] = [
  [motif("<think>[\\s\\S]*?</think>", "i"), " "],
  [motif("```[\\s\\S]*?```"), codeBlock],
  [motif("```[\\s\\S]*$"), codeBlock],
  [motif("~~~[\\s\\S]*?~~~"), codeBlock],
  [motif("`([^`]*)`"), groupe1()],
  [motif("!\\[[^\\]]*\\]\\([^)]*\\)"), " "],
  [motif("\\[([^\\]]*)\\]\\([^)]*\\)"), groupe1()],
  [motif(`</?[A-Za-z][${W}:-]*(?:\\s[^<>\\n]{0,200})?/?>`), " "],
  [motif("^\\s{0,3}#{1,6}\\s*", "m"), ""],
  [motif("^\\s{0,3}>\\s?", "m"), ""],
  [motif("^\\s{0,3}[-*+]\\s+", "m"), ""],
  [motif("^\\s{0,3}\\p{Nd}{1,3}[.)]\\s+", "m"), ""],
  [motif("^[^\\S\\n]*\\|[-:\\s|]+\\|\\s*$", "m"), " "],
  [motif("^[^\\S\\n]*\\|.*\\|\\s*$", "m"), table],
  [motif("~~([^~]+)~~"), groupe1()],
  [motif("\\*\\*([^*]+)\\*\\*"), groupe1()],
  [motif(`(?<![${W}])[*_]([^*_\\n]+)[*_](?![${W}])`), groupe1()],
  [motif("^[^\\S\\n]*[-*_]{3,}\\s*$", "m"), " "],
  [motif("\\[\\^[^\\]]*\\]"), " "],
  [motif("[\u{1F000}-\u{1FAFF}☀-➿⌀-⏿⬀-⯿️‍⃣]"), " "],
];

const PRONONCIATION: readonly (readonly [RegExp, Remplacement])[] = [
  [motif("(\\p{Nd})\\s*°C"), groupe1(() => ` ${t("server:speech.degrees")}`)],
  [motif("(\\p{Nd})\\s*%"), groupe1(() => ` ${t("server:speech.percent")}`)],
  [motif("(?<=\\p{Nd})\\s*€"), () => ` ${t("server:speech.euros")}`],
  [motif("(?<=\\p{Nd})\\s*\\$"), () => ` ${t("server:speech.dollars")}`],
  [motif("(?<=\\s)&(?=\\s)"), () => ` ${t("server:speech.and")} `],
  [motif("(?:(?<!\\s)\\s+)?(?:--!?>|->|=>)\\s*"), () => ` ${t("server:speech.to")} `],
  [motif("[•▪●▸→←]"), " "],
  [motif(`(?<![${W}@])(?:https?://|www\\.)\\S+`), () => ` ${t("server:speech.link")} `],
];

/** The same announcement several times in a row is said once. */
function saidOnce(text: string, announcement: string): string {
  const literal = announcement.replace(/[$()*+.?[\\\]^{|}]/gu, "\\$&");
  return text.replace(motif(`${literal}(?:\\s+${literal})+`), () => announcement);
}

const ESPACES = motif("\\s+");
const PONCTUATION_ORPHELINE = motif("\\s+([,.])");

function appliquer(texte: string, re: RegExp, r: Remplacement): string {
  re.lastIndex = 0;
  return typeof r === "string" ? texte.replace(re, () => r) : texte.replace(re, r);
}

/** Cleaned text; with `maxChars` > 0, cut at the last end of sentence past a third of the cap. */
export function pourLaVoix(texte: string | null | undefined, maxChars = 0): string {
  if (!texte) return "";
  let sortie = safeSlice(texte, 0, ENTREE_MAX);
  for (const [re, r] of REMPLACEMENTS) sortie = appliquer(sortie, re, r);
  for (const [re, r] of PRONONCIATION) sortie = appliquer(sortie, re, r);
  for (const announcement of [codeBlock(), table()]) sortie = saidOnce(sortie, announcement.trim());
  sortie = appliquer(sortie, ESPACES, " ");
  sortie = appliquer(sortie, PONCTUATION_ORPHELINE, groupe1()).trim();
  if (maxChars && sortie.length > maxChars) {
    const tronque = safeSlice(sortie, 0, maxChars);
    const coupe = Math.max(tronque.lastIndexOf(". "), tronque.lastIndexOf("! "), tronque.lastIndexOf("? "));
    sortie = (coupe > Math.floor(maxChars / 3) ? safeSlice(tronque, 0, coupe + 1) : tronque).trim();
  }
  return sortie;
}

/** Something is left to say: two characters or more, one of them alphanumeric. */
export function estPrononcable(texte: string | null | undefined): boolean {
  const nu = (texte ?? "").trim();
  return nu.length >= 2 && /[\p{L}\p{N}]/u.test(nu);
}
