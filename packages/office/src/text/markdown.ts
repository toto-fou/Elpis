// SPDX-License-Identifier: MIT
/** packages/office/src/text/markdown.ts — the Markdown models write, with what a document needs beyond it: charts by reference, sized figures, notes, cross-references, contents, page breaks, pages of another shape. */
import { Lexer, Marked } from "marked";
import type { Token, Tokens } from "marked";
import type { Run } from "./inline";
import { readMath } from "./math";

/** What `{#fig:sales width=60%}` says of the block before it. */
export interface Tags {
  label: string;
  width: string;
  /** Shares of the width the columns of a table have. */
  widths?: number[];
  /** The least height of the rows of a table, in points. */
  rowHeight?: number;
}
/** A chart by its reference or by its values, or a picture by its path, alone on its line. */
export interface FigureToken extends Tags {
  type: "figure";
  raw: string;
  chart: string;
  /** The values of a chart, and what the line above them says of it. */
  data?: { text: string; type: string; title: string };
  path: string;
  caption: string;
}
export interface NoteToken {
  type: "note";
  raw: string;
  id: string;
  text: string;
}
/** Blocks between "::: landscape" (or "::: columns 2") and ":::". */
export interface ZoneToken {
  type: "zone";
  raw: string;
  about: string;
  tokens: Token[];
}
export type Block = Token | FigureToken | NoteToken | ZoneToken;

/** The name `{#…}` gives, in any alphabet. */
const LABEL = /#([\p{L}\p{N}_:.-]+)/u;
export function readTags(text = ""): Tags {
  const [, label = ""] = LABEL.exec(text) ?? [];
  const [, width = ""] = /\bwidth\s*=\s*"?(\d+(?:[.,]\d+)?\s*(?:%|cm|mm|in|pt)?)/iu.exec(text) ?? [];
  const [, shares = ""] = /\b(?:widths|cols)\s*=\s*[["]*([\d.\s,;:%/]+)/iu.exec(text) ?? [];
  const widths = shares
    .split(/[^\d.]+/u)
    .map(Number)
    .filter((share) => share > 0);
  const [, height = "", unit = "cm"] = /\brow_?height\s*=\s*"?([\d.,]+)\s*(cm|mm|in|pt)?/iu.exec(text) ?? [];
  const rowHeight = lengthOf(height + unit);
  return { label, width, ...(widths.length > 0 ? { widths } : {}), ...(rowHeight ? { rowHeight } : {}) };
}

/** "3 cm", "60%" of a width: a length in points; undefined when it is none. */
export function lengthOf(text: string, whole = 0): number | undefined {
  const [, digits = "", unit = "%"] = /^\s*([\d.,]+)\s*(%|cm|mm|in|pt)?\s*$/u.exec(text) ?? [];
  const scales = { "%": whole / 100, cm: 72 / 2.54, mm: 72 / 25.4, in: 72, pt: 1 };
  const points = Number(digits.replace(",", ".")) * scales[unit as keyof typeof scales];
  return points > 0 ? points : undefined;
}

const END = "[ \\t]*(?:\\n+|$)";
const block = (source: string): RegExp => new RegExp(`^ {0,3}(?:${source})${END}`, "iu");
const TAGS = "(?:[ \\t]*\\{([^{}\\n]*)\\})?";
const PICTURE = '!\\[([^\\]\\n]*)\\]\\([ \\t]*<?([^)\\s][^)\\n]*?)>?(?:[ \\t]+"[^"\\n]*")?[ \\t]*\\)';
const CHART = block(`!([0-9a-f]{12})${TAGS}`);
const IMAGE = block(PICTURE + TAGS);
/** "```chart bar {#fig:sales}", then the values. */
const CHART_DATA =
  /^ {0,3}(`{3,}|~{3,})[ \t]*(?:chart|graph|graphique)\b(?![ \t]+(?:TD|TB|BT|LR|RL)\b)[ \t:]*([a-z]*)([^\n{]*)(?:\{([^{}\n]*)\})?[^\n]*\n([^]*?)\n {0,3}\1[ \t]*(?:\n+|$)/iu;
const CONTENTS = block(
  "\\[\\[?_?(?:toc|contents|sommaire|table des mati[eè]res)_?\\]?\\]|\\{:toc\\}|<!--\\s*toc\\s*-->",
);
const BREAK = "(?:page[ -]?break|new[ -]?page|saut de page)";
const NEW_PAGE = block(
  `\\\\(?:newpage|pagebreak|clearpage)|<!--\\s*${BREAK}\\s*-->|\\[${BREAK}\\]|<(?:div|br)[^>\\n]*page-break[^>\\n]*>(?:\\s*</div>)?`,
);
/** A note goes on in the lines set in under it, and in the paragraphs set in by four spaces. */
const NOTE =
  /^\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?: {2,}|\t)[^\n]+|\n[ \t]*\n(?: {4,}|\t)[ \t]*[^\s][^\n]*)*)(?:\n+|$)/u;
const ZONE = /^ {0,3}:::+[ \t]*\{?\.?([\w-][^\n}]*?)\}?[ \t]*(?:\n|$)/u;
/** The line that opens or ends a zone; or a whole block of code, where such a line is a text. */
const ZONE_LINE =
  /^ {0,3}(?:(`{3,}|~{3,})[^\n`]*(?:\n(?! {0,3}\1)[^\n]*)*(?:\n {0,3}\1[^\n]*)?|:::+[ \t]*(\S?)[^\n]*(?:\n+|$))/gmu;
const ZONE_END = block(":::+");
/** An address given apart, "[site]: https://…", and a link that names it. */
const ADDRESS = /^ {0,3}\[(?!\^)([^\]\n]+)\]:[ \t]*<?([^\s<>]+)>?(?:[ \t]+["'(][^\n]*)?$/gmu;
const LINK_BY_NAME = /(?<!!)\[([^\][\n]+)\]\[([^\][\n]*)\]/gu;
/** What ends a paragraph without an empty line before it. */
const OPENING = new RegExp(
  `\\n(?= {0,3}(?:![0-9a-f]{12}\\b|:::|\\\\(?:newpage|pagebreak|clearpage)|\\[\\^[^\\]\\s]+\\]:|${PICTURE}${TAGS}[ \\t]*(?:\\n|$)))`,
  "u",
);

const REFERENCE = /^@((?:fig|tbl|tab|sec)[:_-][\p{L}\p{N}_:.-]*[\p{L}\p{N}_])/u;
/** "$E=mc^2$", "$$…$$", "\\(…\\)", "\\[…\\]"; "$5 and $6", "5$=4" and "$HOME:$PATH" are no formulas. */
const MATH_OPENS = /(?<![\p{L}\p{N}$])\$|\\[([]/u;
const MATH =
  /^(?:\$\$([^$]+)\$\$|\$(?![\s$])((?:\\[^]|[^$\\\n])*[^\s$\\])\$(?![\p{L}\p{N}])|\\\(([^\n]+?)\\\)|\\\[([^]+?)\\\])/u;
/** Whether what stands between these signs is a formula: an amount, or whole words outside a command, are a text. */
const isMath = (text: string): boolean =>
  /[\\^_=<>]/u.test(text) && !/[€£]|\p{L}{4}/u.test(text.replace(/\\[a-z]+(?:\{[^{}]*\})?/giu, " "));

/** The formula a text opens with, as typed, and its runs: none when it holds a command that is not known. */
export function mathIn(source: string): { raw: string; runs: Run[] | null } | null {
  const [raw, ...forms] = MATH.exec(source) ?? [];
  const text = forms.find((form) => form !== undefined)?.trim() ?? "";
  return raw && isMath(text) ? { raw, runs: readMath(text) } : null;
}

const CODE = /(`+)[^]*?\1|(~{3,})[^]*?\2/gu;
/** The formulas of a text that stay as they are typed. */
export function unreadFormulas(text: string): string[] {
  const unread: string[] = [];
  let rest = /\$|\\[([]/u.test(text) ? text.replace(CODE, " ") : "";
  for (let at = rest.search(MATH_OPENS); at >= 0; at = rest.search(MATH_OPENS)) {
    const math = mathIn(rest.slice(at));
    if (math?.runs === null) unread.push(math.raw);
    // What is before the sign that was read says nothing of the next one.
    rest = ` ${rest.slice(at + (math?.raw.length ?? 1))}`;
  }
  return unread;
}
/** Whether a word stands right before what is read: "5$" and "a==b" open nothing. */
const isInWord = (before: readonly Token[]): boolean => /[\p{L}\p{N}]$/u.test(before.at(-1)?.raw ?? "");
const HIGHLIGHT = /^==(?![\s=])([^\n]*?[^\s=])==(?!=)/u;
const RAISED = /^(?:\^([^\s^]{1,24})\^|~([^\s~]{1,24})~(?!~))/u;

/** The paragraphs of a note, each on one line. */
const noteText = (text: string): string =>
  text
    .split(/\n[ \t]*\n/u)
    .map((part) => part.replace(/\s*\n\s*/gu, " ").trim())
    .join("\n");

/** What a zone holds, others among it, and all it takes; one left open goes to the last end there is, or to that of the text. */
function zoneIn(source: string, start: number): readonly [inside: string, raw: string] {
  let depth = 1;
  let [inside, raw] = [source.slice(start), source];
  for (const { index, 0: line, 1: fence, 2: name } of source.matchAll(ZONE_LINE)) {
    if (fence || index < start) continue;
    depth += name ? 1 : -1;
    if (!name) [inside, raw] = [source.slice(start, index), source.slice(0, index + line.length)];
    if (depth === 0) break;
  }
  return [inside, raw];
}

/** What reads a token at the start of a text, knowing those before it. */
type Reader = (
  this: { lexer: Lexer },
  source: string,
  before: readonly Token[],
) => { type: string; raw: string } | undefined;
const reader = (
  name: string,
  level: "block" | "inline",
  tokenizer: Reader,
  start?: (source: string) => number | undefined,
) => ({ name, level, tokenizer, ...(start ? { start } : {}) });

/** A block that is one line, and says all by its kind. */
const line = (type: string, pattern: RegExp) =>
  reader(type, "block", (source) => {
    const [raw] = pattern.exec(source) ?? [];
    return raw ? { type, raw } : undefined;
  });

const dialect = new Marked({
  gfm: true,
  tokenizer: {
    // "5*3*2" is a product, not an emphasis.
    emStrong: (source, _, before = "") => (/\d/u.test(before) && /^\*\d/u.test(source) ? undefined : false),
  },
  extensions: [
    reader(
      "figure",
      "block",
      (source) => {
        const [raw, chart = "", tags] = CHART.exec(source) ?? [];
        if (raw) return { type: "figure", raw, chart, path: "", caption: "", ...readTags(tags) };
        const [data, , type = "", title = "", said, text = ""] = CHART_DATA.exec(source) ?? [];
        if (data) {
          const values = { text, type, title: title.replace(/^[\s"':–-]+|[\s"']+$/gu, "") };
          return {
            type: "figure",
            raw: data,
            chart: "",
            data: values,
            path: "",
            caption: "",
            ...readTags(said),
          };
        }
        const [image, caption = "", path = "", about] = IMAGE.exec(source) ?? [];
        if (!image) return undefined;
        const [, id = ""] = /^!?([0-9a-f]{12})$/u.exec(path) ?? [];
        return { type: "figure", raw: image, chart: id, path, caption, ...readTags(about) };
      },
      // Only the paragraph being read is searched: the rest of the text would be, once per paragraph.
      (source) => {
        const end = source.indexOf("\n\n");
        const at = (end < 0 ? source : source.slice(0, end)).search(OPENING);
        return at < 0 ? undefined : at;
      },
    ),
    line("contents", CONTENTS),
    line("newpage", NEW_PAGE),
    reader("note", "block", (source) => {
      const [raw, id = "", text = ""] = NOTE.exec(source) ?? [];
      return raw ? { type: "note", raw, id, text: noteText(text) } : undefined;
    }),
    reader("zone", "block", function (source) {
      const [first, about = ""] = ZONE.exec(source) ?? [];
      if (first) {
        const [inside, raw] = zoneIn(source, first.length);
        return { type: "zone", raw, about: about.trim(), tokens: this.lexer.blockTokens(inside) };
      }
      const [alone] = ZONE_END.exec(source) ?? [];
      return alone ? { type: "space", raw: alone } : undefined;
    }),
    reader(
      "noteReference",
      "inline",
      (source) => {
        const [raw, id] = /^\[\^([^\]\s]+)\]/u.exec(source) ?? [];
        return raw ? { type: "noteReference", raw, id } : undefined;
      },
      (source) => source.indexOf("[^"),
    ),
    reader(
      "crossReference",
      "inline",
      (source) => {
        const [raw, label] = REFERENCE.exec(source) ?? [];
        return raw ? { type: "crossReference", raw, label } : undefined;
      },
      (source) => source.search(/(?<![\p{L}\d@/.:])@(?:fig|tbl|tab|sec)[:_-]/u),
    ),
    reader(
      "math",
      "inline",
      (source, before) => {
        const math = source.startsWith("$") && isInWord(before) ? null : mathIn(source);
        return math?.runs ? { type: "math", ...math } : undefined;
      },
      (source) => source.search(MATH_OPENS),
    ),
    reader(
      "highlight",
      "inline",
      function (source, before) {
        const [raw, text = ""] = isInWord(before) ? [] : (HIGHLIGHT.exec(source) ?? []);
        return raw ? { type: "highlight", raw, tokens: this.lexer.inlineTokens(text) } : undefined;
      },
      (source) => source.search(/(?<![=\p{L}\p{N}])==(?![\s=])/u),
    ),
    reader(
      "raised",
      "inline",
      (source) => {
        const [raw, above, below = ""] = RAISED.exec(source) ?? [];
        return raw
          ? { type: "raised", raw, text: above ?? below, raised: above === undefined ? "sub" : "super" }
          : undefined;
      },
      (source) => source.search(/\^[^\s^]{1,24}\^|(?<!~)~[^\s~]{1,24}~(?!~)/u),
    ),
  ],
});

/** A block of code, or the sign of a number that stands right after the mark of a point: "- + 8 %". */
const SIGNED_POINT =
  /^ {0,3}(`{3,}|~{3,})[^]*?(?:^ {0,3}\1|$(?![^]))|^(\s*(?:[-*+]|\d{1,9}[.)])[ \t]+)(?=[-+][ \t]+[$€£]?\d)/gmu;

/** The blocks of a text; its links by name get their address, as what they hold is read again alone. */
export function readBlocks(markdown: string): Block[] {
  const text = markdown.replace(SIGNED_POINT, (whole, _, mark?: string) => (mark ? `${mark}\\` : whole));
  const addresses = new Map(
    [...text.matchAll(ADDRESS)].map(([, name = "", to = ""]) => [name.toLowerCase(), to]),
  );
  const linked = text.replace(LINK_BY_NAME, (whole, said: string, name: string) => {
    const address = addresses.get((name || said).toLowerCase());
    return address === undefined ? whole : `[${said}](${address})`;
  });
  return dialect.lexer(linked) as Block[];
}

/** What a line holds: words, marks, links, notes. */
export const readLine = (line: string): Token[] => Lexer.lexInline(line, dialect.defaults);

export const isList = (token: Block): token is Tokens.List => token.type === "list";
