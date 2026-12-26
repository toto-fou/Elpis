// SPDX-License-Identifier: MIT
/** packages/office/src/text/typography.ts — a text as Word corrects it while one types: spaces that do not break inside a number, before its unit and around the signs French sets apart, and true apostrophes. */
import type { Language } from "./language";

const NO_BREAK = "\u00a0";
const GROUPS = /(?<=(?<![\d.,])\d{1,3}(?: \d{3})*) (?=\d{3}(?!\d))/gu;
const UNITS =
  /(?<=\d) (?=(?:[kMG]?[€$£]|Md€|%|‰|°C|[kMGT]?[oB]|[kcm]?m[²³]?|k?g|h|min|ms|s|pts?)(?![\p{L}\p{N}]))/gu;

export function typeset(text: string, language: Language): string {
  const quoted = text.includes("'") ? text.replace(/(?<=\p{L})'(?=[\p{L}\d«"“*])/gu, "’") : text;
  if (!quoted.includes(" ")) return quoted;
  const joined = quoted.replace(GROUPS, NO_BREAK).replace(UNITS, NO_BREAK);
  if (!language.startsWith("fr")) return joined;
  return joined.replace(/ (?=[;:!?»](?:[\s).,»]|$))/gu, NO_BREAK).replace(/(?<=«) /gu, NO_BREAK);
}
