// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/tokens.ts — a formula cut into the tokens Excel reads. */

export type TokenKind =
  | "space"
  | "text"
  | "error"
  | "reference"
  | "column"
  | "function"
  | "list"
  | "number"
  | "name"
  | "operator"
  | "open"
  | "close"
  | "separator"
  | "other";
export interface Token {
  kind: TokenKind;
  text: string;
}

/** Beside a sheet: that of another workbook ("[1]Data"), or several, from one to another ("Jan:Dec"). */
const SHEET = String.raw`(?:(?:'(?:[^']|'')+'|(?:\[[^[\]]+\])?[\p{L}_][\p{L}\d_.]*(?::[\p{L}_][\p{L}\d_.]*)?)!)?`;
const CELL = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}`;
/** What a formula is made of, tried in this order. */
const PATTERNS: readonly (readonly [TokenKind, RegExp])[] = [
  ["space", /\s+/uy],
  ["text", /"(?:[^"]|"")*"/uy],
  ["error", /#(?:N\/A|REF!|DIV\/0!|VALUE!|NAME\?|NUM!|NULL!|SPILL!|CALC!)/uy],
  [
    "reference",
    new RegExp(
      String.raw`${SHEET}(?:${CELL}(?::${CELL})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d{1,7}:\$?\d{1,7})(?![\p{L}\d_.(!\[])`,
      "uy",
    ),
  ],
  ["column", /(?:[\p{L}_][\p{L}\d_.]*)?\[(?:[^[\]]|\[(?:[^[\]']|'.)*\])*\]/uy],
  ["function", /@?[\p{L}_][\p{L}\d_.]*\(/uy],
  ["list", /\{[^{}]*\}/uy],
  ["number", /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/uy],
  ["name", /[\p{L}_\\][\p{L}\d_.\\]*/uy],
  ["operator", /<=|>=|<>|[-+*/^&=<>%]/uy],
  ["open", /\(/uy],
  ["close", /\)/uy],
  ["separator", /[,;]/uy],
  ["other", /[\s\S]/uy],
];

/** The tokens of a formula, without its "=". */
export function tokenize(formula: string): Token[] {
  const tokens: Token[] = [];
  let at = formula.startsWith("=") ? 1 : 0;
  while (at < formula.length)
    for (const [kind, pattern] of PATTERNS) {
      pattern.lastIndex = at;
      const found = pattern.exec(formula);
      if (found === null) continue;
      tokens.push({ kind, text: found[0] });
      at = pattern.lastIndex;
      break;
    }
  return tokens;
}

/** Name of a function token, without the prefix newer functions are stored with. */
export const functionName = (text: string): string =>
  text
    .replace(/\($/u, "")
    .replace(/^@/u, "")
    .toUpperCase()
    .replace(/^(?:_XLFN\.|_XLWS\.)+/u, "");
