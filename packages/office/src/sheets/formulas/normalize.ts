// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/normalize.ts — a formula as Excel stores it, whatever the language and the signs it was written with; what Excel would refuse is refused. */
import { OfficeError } from "../../input/error";
import type { Notes } from "../../input/fields";
import { isSameName, readReference, referenceText } from "./address";
import {
  argumentsOf,
  ENGLISH_NAMES,
  ENGLISH_VALUES,
  isFunction,
  NEWER_FUNCTIONS,
  reachesOutside,
} from "./function-names";
import { functionName, tokenize } from "./tokens";
import type { Token, TokenKind } from "./tokens";

/** What a formula is checked against. */
interface FormulaScope {
  sheets: readonly string[];
  /** Names that stand for cells: those defined in the workbook, those of its tables. */
  names: readonly string[];
  notes: Notes;
}

/** Signs of other languages, and what Excel writes for them. */
const SIGNS: Readonly<Record<string, string>> = {
  "!=": "<>",
  "≠": "<>",
  "==": "=",
  "≥": ">=",
  "≤": "<=",
  "×": "*",
  "÷": "/",
  "−": "-",
};
/** The formula with the signs and the quotes of Excel; what is quoted already, or in brackets, stays. */
const spelled = (formula: string, notes: Notes): string =>
  formula.replace(
    /"(?:[^"]|"")*"|'(?:[^']|'')+'!|\[[^\]]*\]|“([^“”"]*)”|'([^'"]*)'|!=|==|[≠≥≤×÷−]/gu,
    (part: string, curly?: string, single?: string) => {
      const inside = curly ?? single;
      const known = inside === undefined ? (SIGNS[part] ?? part) : `"${inside}"`;
      if (known !== part) notes.fix(`${part} written ${known} in formulas`);
      return known;
    },
  );

/** Names a formula gives to its own values, in lower case: LET(x, …), LAMBDA(x, …). */
function declaredIn(tokens: readonly Token[]): Set<string> {
  const names = new Set<string>();
  const around: { name: string; argument: number }[] = [];
  for (const [i, { kind, text }] of tokens.entries()) {
    const inner = around.at(-1);
    if (kind === "function" || kind === "open")
      around.push({ name: kind === "open" ? "" : functionName(text), argument: 0 });
    else if (kind === "close") around.pop();
    else if (kind === "separator" && inner) inner.argument += 1;
    else if (kind === "name" && tokens[i + 1]?.kind === "separator") {
      const isAlone = ["function", "separator"].includes(tokens[i - 1]?.kind ?? "");
      if (isAlone && (inner?.name === "LAMBDA" || (inner?.name === "LET" && inner.argument % 2 === 0)))
        names.add(ownName(text));
    }
  }
  return names;
}
/** A name declared in a formula, as it is compared: files store it with a prefix. */
const ownName = (text: string): string => text.toLowerCase().replace(/^_xlpm\.|\($/gu, "");

/** Kinds of tokens that end a value, and those a space may part: the cells both hold. */
const VALUES: ReadonlySet<TokenKind | undefined> = new Set([
  "text",
  "error",
  "reference",
  "column",
  "list",
  "number",
  "name",
  "close",
]);
const CELLS: ReadonlySet<TokenKind | undefined> = new Set([
  "reference",
  "column",
  "name",
  "close",
  "function",
  "open",
]);

/** What Excel would refuse in the order of the tokens; null when it reads them all. */
function faultIn(tokens: readonly Token[]): string | null {
  /** Functions and parentheses around the token, with their arguments. */
  const around: { name: string; count: number }[] = [];
  let before: TokenKind | undefined;
  let isSpaced = false;
  for (const { kind, text } of tokens) {
    if (kind === "space") {
      isSpaced = true;
      continue;
    }
    const isAfter = VALUES.has(before);
    const inner = around.at(-1);
    switch (kind) {
      case "separator":
        if (!inner) return `has a '${text}' outside a function`;
        if (!inner.name && !isAfter) return `has nothing before '${text}'`;
        inner.count += 1;
        break;
      case "close": {
        if (!inner) return "has a ')' without its '('";
        if (!isAfter && before !== "separator" && before !== "function") return "has nothing before ')'";
        around.pop();
        const [least = 0, most = 255, step = 1] = argumentsOf(inner.name);
        const count = before === "function" ? 0 : inner.count;
        if (count < least || count > most || (count - least) % step !== 0) {
          const takes = `${least === most ? least : `${least} to ${most}`}${step > 1 ? `, by ${step}` : ""}`;
          return `has ${count} argument(s) in ${inner.name}, which takes ${takes}`;
        }
        break;
      }
      case "operator":
        if (!isAfter && text !== "+" && text !== "-") return `has nothing before '${text}'`;
        // "50%" is a value.
        if (text === "%") continue;
        break;
      case "other":
        if (text !== ":" || !isAfter) return `has a ${text} that Excel does not read`;
        break;
      default:
        // LAMBDA(…)(…) is a call; two ranges side by side are the cells they share.
        if (isAfter && !(before === "close" && kind === "open"))
          if (!isSpaced || !CELLS.has(before) || !CELLS.has(kind)) return `has no operator before ${text}`;
        if (kind === "function") around.push({ name: functionName(text), count: 1 });
        else if (kind === "open") around.push({ name: "", count: 1 });
    }
    before = kind;
    isSpaced = false;
  }
  if (around.length > 0) return "has a '(' that is not closed";
  return VALUES.has(before) ? null : "stops before its end";
}

/** A formula as Excel stores it: French names and ";" translated, newer functions prefixed. Refuses what Excel would refuse. */
export function normalizeFormula(
  given: string,
  where: string,
  { sheets, names, notes }: FormulaScope,
): string {
  const refuse = (why: string, how: string): OfficeError =>
    new OfficeError(`${where}: formula ${given} ${why}`, { code: "bad_formula", fix: how });
  const tokens = tokenize(spelled(given, notes));
  const semicolons = tokens.some((t) => t.text === ";");
  const own = declaredIn(tokens.filter((t) => t.kind !== "space"));
  const written: string[] = [];
  for (const [i, { kind, text }] of tokens.entries()) {
    const next = tokens[i + 1]?.text;
    let out = text;
    if (kind === "function") {
      const name = functionName(text);
      const english = ENGLISH_NAMES[name.normalize("NFD").replace(/\p{M}/gu, "")];
      const known = isFunction(name) ? name : english;
      if (reachesOutside(name))
        throw refuse(`uses ${name}(), which reaches outside the workbook`, "put the values in the sheet");
      if (own.has(ownName(text))) out = `_xlpm.${text.replace(/^_xlpm\./iu, "")}`;
      else if (known === undefined)
        throw refuse(
          `uses ${name}(), which is not an Excel function`,
          "use an existing function, by its English name",
        );
      else {
        if (known !== name) notes.fix(`function ${name} written ${known}`);
        out = `${NEWER_FUNCTIONS[known] ?? ""}${known}(`;
      }
    } else if (kind === "separator" && semicolons) {
      if (text === ";") {
        out = ",";
        notes.fix("';' between arguments written ','");
      } else if (tokens[i - 1]?.kind === "number" && tokens[i + 1]?.kind === "number") out = ".";
    } else if (kind === "name") {
      const name = ownName(text);
      const value = ENGLISH_VALUES[name];
      if (own.has(name)) out = `_xlpm.${text.replace(/^_xlpm\./iu, "")}`;
      else if (value !== undefined) out = value;
      else if (!names.some((n) => isSameName(n, text)))
        notes.warn(
          `formulas: '${text}' is no name of this workbook, Excel shows #NAME? (a column is [${text}])`,
        );
    } else if (kind === "reference") {
      const reference = readReference(text);
      if (reference === null)
        throw refuse(`points outside the sheet (${text})`, "use cells between A1 and XFD1048576");
      const { sheet } = reference;
      if (sheet?.includes("["))
        throw refuse(`reads another workbook (${text})`, "put the values in the sheet");
      if (sheet !== null) {
        // "Jan:Dec" is all the sheets from one to another.
        const found = sheet.split(":").map((name) => {
          const known = sheets.find((s) => isSameName(s, name));
          if (known !== undefined) return known;
          throw refuse(`uses sheet '${name}', which does not exist`, `sheets: ${sheets.join(", ")}`);
        });
        out = referenceText({ ...reference, sheet: found.join(":") });
      }
      // "D2#": all the cells the formula of D2 fills.
      if (next === "#") out = `_xlfn.ANCHORARRAY(${out})`;
    } else if ((text === "#" && tokens[i - 1]?.kind === "reference") || text === "@") {
      out = "";
    } else if (kind === "error" && text === "#REF!")
      throw refuse("contains #REF!", "point it to existing cells");
    else if (text === "&" && next === "&") throw refuse("uses &&", "write AND(a, b)");
    else if (text === "|" && next === "|") throw refuse("uses ||", "write OR(a, b)");
    else if (text === "|") throw refuse("calls another program", "put the values in the sheet");
    written.push(out);
  }
  const formula = `=${written.join("")}`;
  const fault = faultIn(tokenize(formula));
  if (fault === null) return formula;
  throw refuse(fault, "write it as Excel does: \"texts\", 1.5 for decimals, 'Sheet name'!A1, =IF(A2>0,1,0)");
}
