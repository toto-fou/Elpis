// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/pattern-refusals.ts — the file browser's refusal of a pattern or a template, worded in French for the person who typed it. */
import type { PatternError, UnsupportedConstruct } from "../mcp/fs/pattern";

const JAVASCRIPT = "cette recherche attend une expression régulière JavaScript";

/** The end of the sentence after the construct's token, per construct. */
const CONSTRUCT_TEXTS: Readonly<Record<UnsupportedConstruct, string>> = {
  "verbose-flag": "n'y existe pas : écrivez l'expression sans le mode verbeux.",
  "inline-flag": "n'y existe pas : seules (?i), (?m) et (?s) sont acceptées, en tête d'expression.",
  "inline-flags-position": "n'y est acceptée qu'en tête d'expression, ou limitée à un groupe : (?i:…).",
  "group-syntax": "n'y existe pas : nommez un groupe avec (?<nom>…).",
  "atomic-group": "n'y existe pas : utilisez un groupe ordinaire.",
  "conditional-group": "n'y existe pas : écrivez deux alternatives séparées par |.",
  "comment-group": "n'y existe pas : retirez le commentaire.",
  "class-not-word": "n'y existe pas entre crochets : écrivez [^\\p{L}\\p{N}_] hors des crochets.",
  "named-character": "n'y existe pas : écrivez le caractère lui-même ou \\u{…}.",
  "possessive-quantifier": "n'y existe pas : utilisez un quantificateur ordinaire.",
};

/** The JavaScript engine's messages for the mistakes people make most. */
const ENGINE_TEXTS: ReadonlyMap<string, string> = new Map([
  ["Unterminated group", "parenthèse ouvrante sans parenthèse fermante."],
  ["Unmatched ')'", "parenthèse fermante sans parenthèse ouvrante."],
  ["Unterminated character class", "crochet ouvrant sans crochet fermant."],
  ["Nothing to repeat", "répétition (*, +, ? ou {…}) sans rien à répéter."],
  ["numbers out of order in {} quantifier", "bornes inversées dans {…}."],
  ["Incomplete quantifier", "répétition {…} incomplète."],
  ["Invalid capture group name", "nom de groupe invalide."],
  ["Duplicate capture group name", "deux groupes portent le même nom."],
  ["Invalid named capture referenced", "référence à un groupe nommé qui n'existe pas."],
  ["Invalid property name", "propriété Unicode inconnue dans \\p{…}."],
  ["Range out of order in character class", "intervalle inversé entre crochets."],
  ["Invalid character class", "intervalle impossible entre crochets."],
  ["Invalid escape", "échappement inconnu."],
  ["Invalid Unicode escape", "échappement Unicode invalide."],
  ["\\ at end of pattern", "barre oblique inverse seule en fin d'expression."],
  ["Invalid group", "groupe invalide."],
]);

function engineText(message: string): string {
  return ENGINE_TEXTS.get(message.replace(/^Invalid regular expression: /u, "")) ?? "expression mal formée.";
}

/** `Regex invalide : …` or `Remplacement invalide : …`, worded for the person. */
export function refusalMessage(e: PatternError): string {
  const r = e.refusal;
  switch (r.kind) {
    case "construct":
      return `Regex invalide : ${JAVASCRIPT} ; la tournure « ${r.token} » ${CONSTRUCT_TEXTS[r.construct]}`;
    case "engine":
      return `Regex invalide : ${engineText(e.message)}`;
    case "guard":
      return r.guard === "nested-quantifier"
        ? "Regex invalide : cette expression risque de tourner sans fin (répétition imbriquée, comme (a+)+) ; simplifiez-la."
        : "Regex invalide : expression trop longue (2 000 caractères au plus).";
    case "template-escape":
      return `Remplacement invalide : « ${r.token} » n'est pas accepté ; les échappements sont \\n, \\t, \\r et \\\\, les groupes \\1, \\g<nom> ou $1.`;
    case "template-whole-match":
      return "Remplacement invalide : « \\0 » n'est pas accepté ; écrivez \\g<0> ou $& pour tout le texte trouvé.";
    case "template-end":
      return "Remplacement invalide : barre oblique inverse seule en fin de texte ; doublez-la : \\\\.";
    case "template-group":
      return typeof r.group === "number"
        ? `Remplacement invalide : le groupe ${r.group} n'existe pas dans l'expression.`
        : `Remplacement invalide : le groupe « ${r.group} » n'existe pas dans l'expression.`;
    case "template-name":
      return "Remplacement invalide : un groupe nommé s'écrit \\g<nom>.";
    default: {
      const exhaustive: never = r;
      return exhaustive;
    }
  }
}
