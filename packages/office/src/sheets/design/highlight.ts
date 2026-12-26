// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/design/highlight.ts — conditional formats asked in plain words: the sign of a change, bars, a scale, a limit, a status. */
import type { Hex } from "../../design/color";
import type { Theme } from "../../design/theme";
import { fold, isFields, Notes, plainText, rename, unwrapJson } from "../../input/fields";
import type { Aliases } from "../../input/fields";
import { x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { areaText, cellName } from "../formulas/address";
import type { TableArea } from "../formulas/table";
import type { Language } from "../../text/language";
import type { Styles } from "./styles";
import { Formula } from "../formulas/formula";
import { ENGLISH_VALUES } from "../formulas/function-names";
import { readLimit } from "../formulas/number-code";
import { columnNamed, dataRows, findColumn } from "../formulas/table";
import type { Content } from "../formulas/values";

const FIELDS = {
  column: ["colonne", "col", "field"],
  rule: ["type", "when", "condition", "regle", "style"],
  as: ["tone", "color", "couleur", "meaning"],
} satisfies Aliases;
type Tone = "good" | "bad" | "warning";
const TONES = {
  good: ["green", "vert", "ok", "positive", "success"],
  bad: ["red", "rouge", "negative", "danger", "error"],
  warning: ["orange", "yellow", "jaune", "attention"],
} satisfies Aliases;
const toneOf = (word: unknown): Tone | undefined => named(TONES, fold(word));
/** Rules one word asks for. */
const WORDS = {
  sign: ["change", "evolution", "variation", "delta", "signe", "positive_negative"],
  bars: ["bar", "data_bars", "databar", "barres"],
  scale: ["color_scale", "heatmap", "gradient", "echelle"],
  status: ["statut", "state", "etat"],
} satisfies Aliases;
/** The name a word stands for, exactly: "red" in a rule must not be taken for another one. */
const named = <Name extends string>(names: Aliases<Name>, word: string): Name | undefined =>
  (Object.keys(names) as Name[]).find((name) => name === word || names[name].includes(word));
/** Words of a status column whose meaning needs no explanation. */
const STATUS: Readonly<Record<Tone, RegExp>> = {
  good: /^(?:done|ok|fait|termine|livre|paid|paye|valide|approved|closed|atteint|conforme|oui|yes)$/u,
  bad: /^(?:late|ko|en_retard|retard|bloque|blocked|failed|echec|rejected|refuse|overdue|critique|non|no)$/u,
  warning: /^(?:in_progress|en_cours|a_surveiller|pending|en_attente|partial|partiel|a_risque|at_risk)$/u,
};
const OPERATORS: Readonly<Record<string, string>> = {
  ">": "greaterThan",
  ">=": "greaterThanOrEqual",
  "<": "lessThan",
  "<=": "lessThanOrEqual",
  "=": "equal",
  "<>": "notEqual",
  "!=": "notEqual",
};

/** Whether each operator holds between 0 and a limit. */
const HOLDS_FOR_0: Readonly<Record<string, (limit: number) => boolean>> = {
  greaterThan: (limit) => limit < 0,
  greaterThanOrEqual: (limit) => limit <= 0,
  lessThan: (limit) => limit > 0,
  lessThanOrEqual: (limit) => limit >= 0,
  equal: (limit) => limit === 0,
  notEqual: (limit) => limit !== 0,
};

/** Colours of a tone: the text, and a wash of it behind. */
const inks = (theme: Theme): Readonly<Record<Tone, readonly [ink: Hex, wash: Hex]>> => ({
  good: [theme.positive, "E3F4EA"],
  bad: [theme.negative, "FBE7E6"],
  warning: [theme.warning, "FCF1D8"],
});

interface Context {
  language: Language;
  theme: Theme;
  styles: Styles;
  notes: Notes;
}
/** What the cells of a column hold, and their format. */
interface Cells {
  values: (column: number) => Content[];
  code: (column: number) => string;
}

/** Rules one by one, from a list of them or from {"Column": rule}. */
function rulesIn(
  given: unknown,
  columns: readonly string[],
  notes: Notes,
): Partial<Record<keyof typeof FIELDS, unknown>>[] {
  return [unwrapJson(given)].flat().flatMap((item: unknown) => {
    if (!isFields(item)) {
      notes.warn(`highlight: '${plainText(item)}' is not {column, rule}: it is ignored`);
      return [];
    }
    const fields = rename(item, FIELDS, new Notes());
    const isNamed = Object.keys(item).every((key) => columnNamed(key, columns) !== undefined);
    if ("column" in fields && "rule" in fields && !isNamed)
      return [rename(item, FIELDS, notes, "highlight: ")];
    return Object.entries(item).map(([column, rule]) =>
      isFields(rule) && "rule" in rule
        ? { ...rename(rule, FIELDS, notes, "highlight: "), column }
        : { column, rule },
    );
  });
}

/** Up to what the limits of shares are parts of the whole: 2 when 1.05 is 105 %, 1 when 2 is 2 %; they are all written the same way, that of the cells when they do not tell. */
function wholeUpTo(rules: readonly unknown[], values: readonly Content[]): number {
  const said = rules
    .map((rule) => (isFields(rule) ? Object.entries(rule).join(" ") : plainText(rule)))
    .join(" ");
  const limits = Array.from(said.matchAll(/[<>=]\s*-?(\d+(?:[.,]\d+)?)(?!\d|[.,]\d|\s*%)/gu), ([, n = ""]) =>
    Number(n.replace(",", ".")),
  );
  if (limits.some((n) => n > 2)) return 1;
  if (limits.some((n) => n > 0 && n <= 1)) return 2;
  const cells = values.filter((value) => typeof value === "number");
  const usual = cells.length > 0 ? cells.reduce((sum, n) => sum + Math.abs(n), 0) / cells.length : 1;
  return usual > (limits.every(Number.isInteger) ? 1 : 0.15) ? 2 : 1;
}

/** A limit as the cells of a column hold it: true or false, a day, a number, a text. */
function limitIn(
  given: string,
  column: string,
  values: readonly Content[],
  code: string,
  most: number,
  { language, notes }: Context,
): string | number | boolean {
  const plain = given.replace(/^["']|["']$/gu, "");
  const said = ENGLISH_VALUES[plain.toLowerCase()];
  if (said !== undefined && values.some((v) => typeof v === "boolean")) return said === "TRUE";
  if (!values.some((v) => typeof v === "number" || v instanceof Formula)) return plain;
  const told = (note: string): void => notes.fix(`highlight '${column}': ${note}`);
  return readLimit(plain, code, language, told, most) ?? plain;
}

/** The conditional formats asked for the columns of a table. */
export function highlight(given: unknown, table: TableArea, cells: Cells, context: Context): XmlElement[] {
  const { theme, styles, notes } = context;
  const colors = inks(theme);
  const { first, last } = dataRows(table);
  // The lowest wins where two apply.
  let priority = 1;
  const all = rulesIn(given, table.columns, notes);
  return all.flatMap(({ column: name, rule: asked, as }) => {
    const column = findColumn(plainText(name), table.columns, "highlight", notes);
    const at = table.area.left + table.columns.indexOf(column);
    const values = cells.values(at);
    const beside = all.filter((one) => plainText(one.column) === plainText(name)).map(({ rule }) => rule);
    const most = wholeUpTo(beside, values);
    // What a formula gives is not known here.
    const texts = new Set(values.flatMap((one) => (one instanceof Formula ? [] : [plainText(one)])));
    const rule = (attributes: Record<string, string | number>, content?: XmlElement): XmlElement =>
      x("cfRule", { ...attributes, priority: priority++ }, content);
    const format = (tone: Tone): { dxfId: number } => {
      const [color, fill] = colors[tone];
      return { dxfId: styles.conditional({ color, fill }) };
    };
    /** Excel takes an empty cell for 0: a rule that holds for 0 stops at those. */
    const guard: XmlElement[] = [];
    const is = (operator: string, value: string | number | boolean, look: { dxfId: number }): XmlElement => {
      if (typeof value === "number" && guard.length === 0 && HOLDS_FOR_0[operator]?.(value))
        guard.push(
          rule(
            { type: "containsBlanks", stopIfTrue: 1 },
            x("formula", null, `LEN(TRIM(${cellName(first, at)}))=0`),
          ),
        );
      return rule(
        { type: "cellIs", ...look, operator },
        x(
          "formula",
          null,
          typeof value === "string" ? `"${value.replaceAll('"', '""')}"` : String(value).toUpperCase(),
        ),
      );
    };
    const limit = (text: string): string | number | boolean =>
      limitIn(text, column, values, cells.code(at), most, context);
    /** Bars and scales go from one bound to another. */
    const graded = (type: string, bounds: XmlElement[], inksOf: readonly Hex[]): XmlElement =>
      rule(
        { type },
        x(
          type,
          null,
          bounds,
          inksOf.map((ink) => x("color", { rgb: `FF${ink}` })),
        ),
      );
    /** The rule of a limit or of a rank: "<0.2", ">0 bad", "top 3". */
    const ruleOf = (text: string, tone?: Tone): XmlElement[] => {
      const word = fold(text);
      const [, side] = /^(above|below)_average$/u.exec(word) ?? [];
      if (side) {
        const isAbove = side === "above";
        const look = format(tone ?? (isAbove ? "good" : "bad"));
        return [rule({ type: "aboveAverage", ...look, ...(isAbove ? {} : { aboveAverage: 0 }) })];
      }
      const [, end = "", rank] = /^(top|bottom|best|worst)_?(\d{1,3})$/u.exec(word) ?? [];
      if (rank) {
        const isLow = end === "bottom" || end === "worst";
        const look = format(tone ?? (isLow ? "bad" : "good"));
        return [rule({ type: "top10", ...look, rank, ...(isLow ? { bottom: 1 } : {}) })];
      }
      const [, sign = "", said = ""] = /^(<=|>=|<>|!=|<|>|=)\s*(.+)$/u.exec(text) ?? [];
      const [, before, last] = /^(.+?)\s+(\S+)$/u.exec(said) ?? [];
      const own = toneOf(last);
      const wanted = limit(own && before ? before : said);
      const isOrder = /^[<>]=?$/u.test(sign);
      // Nothing is above or below a word: Excel would compare it in silence.
      if (!said || (isOrder && typeof wanted !== "number")) return [];
      const usual = isOrder && sign.startsWith("<") ? "bad" : "good";
      return [is(OPERATORS[sign] ?? "equal", wanted, format(tone ?? own ?? usual))];
    };
    const text = plainText(asked).trim();
    /** The rules a word asks for, else those of a limit. */
    const rulesOf = (): XmlElement[] => {
      switch (named(WORDS, fold(text))) {
        case "sign": {
          const bold = ([color]: readonly [Hex, Hex]): { dxfId: number } => ({
            dxfId: styles.conditional({ color, bold: true }),
          });
          return [is("greaterThan", 0, bold(colors.good)), is("lessThan", 0, bold(colors.bad))];
        }
        case "bars": {
          const bounds = [x("cfvo", { type: "num", val: 0 }), x("cfvo", { type: "max" })];
          return [graded("dataBar", bounds, [theme.accentSoft])];
        }
        case "scale": {
          const bounds = [x("cfvo", { type: "min" }), x("cfvo", { type: "max" })];
          return [graded("colorScale", bounds, ["FFFFFF", theme.accentSoft])];
        }
        case "status":
          return [...texts].flatMap((value) => {
            const meaning = (Object.keys(STATUS) as Tone[]).find((t) => STATUS[t].test(fold(value)));
            return meaning ? [is("equal", value, format(meaning))] : [];
          });
        default:
          return ruleOf(text, toneOf(as));
      }
    };
    const rules = isFields(asked)
      ? Object.entries(asked).flatMap(([key, meaning]) => {
          // {">0": "bad"}, or {"bad": ">0"}.
          const [value, tone] = toneOf(meaning) ? [key, toneOf(meaning)] : [plainText(meaning), toneOf(key)];
          const isValue = texts.has(value);
          const found = isValue ? [] : ruleOf(value, tone);
          if (tone && (found.length > 0 || !/^[<>]/u.test(value)))
            return found.length > 0 ? found : [is("equal", limit(value), format(tone))];
          notes.warn(
            tone
              ? `highlight '${column}': '${value}' is not a limit for this column: it is not applied`
              : `highlight '${column}': '${plainText(meaning)}' is not good, bad or warning`,
          );
          return [];
        })
      : rulesOf();
    if (rules.length === 0) {
      if (!isFields(asked))
        notes.warn(
          `highlight '${column}': rule '${text}' not applied (rules: sign, bars, scale, status, top 3, above average, a limit such as "<0.2", or {">0": "bad", "Late": "bad"})`,
        );
      return [];
    }
    return [
      x(
        "conditionalFormatting",
        { sqref: areaText({ top: first, bottom: last, left: at, right: at }) },
        guard,
        rules,
      ),
    ];
  });
}
