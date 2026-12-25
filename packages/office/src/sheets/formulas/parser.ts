// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/parser.ts — a formula turned into the tree it is computed from. */
import { readReference } from "./address";
import { taken } from "./function-names";
import { functionName, tokenize } from "./tokens";
import type { TokenKind } from "./tokens";
import { isSteady, readsPlace, UnreadFormula } from "./tree";
import type { FormulaNode } from "./tree";

/** The values written between braces, column by column. */
function readList(text: string): (number | string | boolean)[][] | null {
  const rows = [...text.slice(1, -1).matchAll(/([;,]?)\s*("(?:[^"]|"")*"|[^;,"]+)\s*/gu)].reduce<
    (number | string | boolean | null)[][]
  >((read, [, separator, item = ""]) => {
    const value = item.startsWith('"')
      ? item.slice(1, -1).replaceAll('""', '"')
      : /^(?:true|false)$/iu.test(item.trim())
        ? item.trim().toLowerCase() === "true"
        : item.trim() !== "" && Number.isFinite(Number(item))
          ? Number(item)
          : null;
    if (separator !== "," || read.length === 0) read.push([value]);
    else read.at(-1)?.push(value);
    return read;
  }, []);
  const [first = []] = rows;
  const columns = first.map((_, c) => rows.flatMap((row) => row[c] ?? []));
  return columns.length > 0 && columns.every((c) => c.length === rows.length) ? columns : null;
}

const LEVELS: readonly (readonly string[])[] = [
  ["=", "<>", "<", ">", "<=", ">="],
  ["&"],
  ["+", "-"],
  ["*", "/"],
  ["^"],
];

/** The tree of a formula, with Excel's priorities. */
export function parseFormula(formula: string): FormulaNode {
  const tokens = tokenize(formula).filter((t) => t.kind !== "space");
  let at = 0;
  const take = (kind: TokenKind, text?: string): boolean => {
    const token = tokens[at];
    const found = token?.kind === kind && (text === undefined || token.text === text);
    if (found) at += 1;
    return found;
  };
  const level = (depth: number): FormulaNode => {
    const operators = LEVELS[depth];
    if (operators === undefined) return postfix();
    let left = level(depth + 1);
    for (
      let token = tokens[at];
      token?.kind === "operator" && operators.includes(token.text);
      token = tokens[at]
    ) {
      at += 1;
      left = { type: "operation", operator: token.text, left, right: level(depth + 1) };
    }
    return left;
  };
  const postfix = (): FormulaNode => {
    let of = prefix();
    while (take("operator", "%")) of = { type: "percent", of };
    return of;
  };
  const prefix = (): FormulaNode => {
    if (take("operator", "-")) return { type: "negate", of: prefix() };
    if (take("operator", "+")) return prefix();
    return operand();
  };
  const operand = (): FormulaNode => {
    const token = tokens[at];
    if (token === undefined) throw new UnreadFormula("unexpected end");
    at += 1;
    const { kind, text } = token;
    switch (kind) {
      case "number":
        return { type: "value", value: Number(text) };
      case "text":
        return { type: "value", value: text.slice(1, -1).replaceAll('""', '"') };
      case "error":
        return { type: "error", code: text };
      case "column":
        return { type: "column", text };
      case "list": {
        const columns = readList(text);
        if (columns) return { type: "list", columns };
        break;
      }
      case "reference": {
        const reference = readReference(text);
        if (reference) return { type: "reference", reference };
        break;
      }
      case "name":
        if (/^(?:true|false)$/iu.test(text)) return { type: "value", value: text.toLowerCase() === "true" };
        return { type: "name", name: text.toLowerCase() };
      case "open": {
        const inside = level(0);
        if (take("close")) return inside;
        break;
      }
      case "function": {
        const args: FormulaNode[] = [];
        if (!take("close")) {
          do
            args.push(
              tokens[at]?.kind === "separator" || tokens[at]?.kind === "close"
                ? { type: "value", value: null }
                : level(0),
            );
          while (take("separator", ","));
          if (!take("close")) break;
        }
        const name = functionName(text);
        const call = {
          type: "call" as const,
          name,
          args,
          takes: args.map((_, i) => taken(name, i)),
          steady: false,
        };
        call.steady = name !== "ROW" && name !== "COLUMN" && args.every(isSteady) && !readsPlace(call);
        return call;
      }
      default:
    }
    throw new UnreadFormula(`unexpected ${text}`);
  };
  const tree = level(0);
  if (at < tokens.length) throw new UnreadFormula(`unexpected ${tokens[at]?.text ?? ""}`);
  return tree;
}
