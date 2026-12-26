// SPDX-License-Identifier: MIT
/** packages/office/src/text/inline.ts — the Markdown inside a line (bold, italic, code, links…) read as runs of text of one look each. */
import type { Token, Tokens } from "marked";

import { unescapeText } from "../ooxml/xml";
import { readLine, readTags } from "./markdown";

export interface RunLook {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  underline?: boolean;
  highlight?: boolean;
  code?: boolean;
  /** A sign many typefaces lack: written in one that has it. */
  symbol?: boolean;
  raised?: "super" | "sub";
  link?: string;
  /** The note it calls, the figure or the heading it names: a document writes them, elsewhere they stay as typed. */
  note?: string;
  reference?: string;
  /** A picture in the line, its text being what it shows: a document places it, elsewhere the text stays. */
  picture?: { path: string; width: string };
  /** Written as it is, as in a block of code: no sign of it is corrected. */
  literal?: boolean;
}
export interface Run extends RunLook {
  /** A line break is "\n". */
  text: string;
}

const NAMED: Readonly<Record<string, string>> = {
  nbsp: "\u00a0",
  euro: "€",
  hellip: "…",
  ndash: "–",
  mdash: "—",
  laquo: "«",
  raquo: "»",
  times: "×",
  rarr: "→",
  deg: "°",
  bull: "•",
  copy: "©",
  oelig: "œ",
  aelig: "æ",
  szlig: "ß",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
};
/** "&eacute;" is a letter, then its accent. */
const ACCENTS: Readonly<Record<string, string>> = {
  acute: "\u0301",
  grave: "\u0300",
  circ: "\u0302",
  tilde: "\u0303",
  uml: "\u0308",
  cedil: "\u0327",
};
const ENTITY =
  /&(?:(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos)|([a-z])(acute|grave|circ|tilde|uml|cedil)|([a-z]+));/giu;
/** A text without its entities; one that is not known stays as it is typed. */
const decode = (text: string): string =>
  text.replace(ENTITY, (whole, usual?: string, letter?: string, accent = "", name = "") =>
    usual
      ? unescapeText(whole.toLowerCase())
      : letter
        ? (letter + (ACCENTS[accent] ?? "")).normalize("NFC")
        : (NAMED[name] ?? whole),
  );

/** Signs and pictograms most typefaces lack. */
const SIGNS = /([\u2300-\u23ff\u25a0-\u27bf\u2b00-\u2bff\u{1f000}-\u{1faff}]+)/u;

/** A text as runs of one look, its signs apart. */
function plainRuns(text: string, look: RunLook = {}): Run[] {
  if (!SIGNS.test(text)) return text ? [{ ...look, text }] : [];
  const pieces = text.replaceAll("\ufe0f", "").split(SIGNS);
  return pieces.flatMap((piece, i) =>
    piece ? [{ ...look, ...(i % 2 === 1 ? { symbol: true } : {}), text: piece }] : [],
  );
}

/** What the marks of Markdown give. */
const EMPHASES: Readonly<Record<string, RunLook>> = {
  strong: { bold: true },
  em: { italic: true },
  del: { strike: true },
  highlight: { highlight: true },
};
/** HTML tags models use inside a line, and the look they give. */
const TAGS: Readonly<Record<string, RunLook>> = {
  sup: { raised: "super" },
  sub: { raised: "sub" },
  u: { underline: true },
  mark: { highlight: true },
  b: { bold: true },
  strong: { bold: true },
  i: { italic: true },
  em: { italic: true },
  s: { strike: true },
  code: { code: true },
  kbd: { code: true },
};
/** The names of HTML: what else stands between "<" and ">" is a text. */
const HTML =
  /^(?:a|abbr|article|aside|audio|b|big|blockquote|body|br|button|caption|center|cite|code|col|colgroup|dd|del|details|div|dl|dt|em|figcaption|figure|font|footer|form|h[1-6]|head|header|hr|html|i|iframe|img|input|ins|kbd|li|link|main|mark|meta|nav|ol|p|picture|pre|q|s|samp|script|section|small|source|span|strike|strong|style|sub|summary|sup|svg|table|tbody|td|tfoot|th|thead|tr|tt|u|ul|var|video|wbr)$/iu;

/** A text without the tags of HTML it holds. */
export const withoutTags = (text: string): string =>
  text.replace(/<!--[\s\S]*?-->|<\/?([a-z][a-z0-9]*)[^>]*>/giu, (whole, name?: string) =>
    name === undefined || HTML.test(name) ? " " : whole,
  );

/** Adds the runs of tokens already read, in a look. */
export function readRuns(tokens: readonly Token[], look: RunLook, runs: Run[] = []): Run[] {
  const opened: { name: string; look: RunLook }[] = [];
  const looks = (): RunLook => Object.assign({}, look, ...opened.map((tag) => tag.look)) as RunLook;
  const add = (text: string): void => {
    runs.push(...plainRuns(text, looks()));
  };
  const within = (token: Token, more: RunLook): void => {
    readRuns((token as Tokens.Generic).tokens ?? [], { ...looks(), ...more }, runs);
  };
  let size = "";
  for (const [i, token] of tokens.entries()) {
    // "{width=3cm}" after a picture is not a text.
    const given = size;
    size = "";
    if (given && token.raw.startsWith(given)) {
      add(decode(token.raw.slice(given.length)));
      continue;
    }
    switch (token.type) {
      case "strong":
      case "em":
      case "del":
      case "highlight":
        within(token, EMPHASES[token.type] ?? {});
        break;
      case "link":
        within(token, { link: (token as Tokens.Link).href });
        break;
      case "codespan":
        runs.push({ ...look, code: true, text: (token as Tokens.Codespan).text });
        break;
      case "raised": {
        const { text, raised } = token as Tokens.Generic & Pick<RunLook, "raised">;
        if (raised) runs.push({ ...look, raised, text: String(text) });
        break;
      }
      case "math":
        runs.push(...(token as Tokens.Generic & { runs: Run[] }).runs.map((run) => ({ ...looks(), ...run })));
        break;
      case "noteReference":
        runs.push({ ...look, note: String((token as Tokens.Generic)["id"]), text: token.raw });
        break;
      case "crossReference":
        runs.push({ ...look, reference: String((token as Tokens.Generic)["label"]), text: token.raw });
        break;
      case "br":
        add("\n");
        break;
      case "image": {
        const { href, text } = token as Tokens.Image;
        [size = ""] = /^\{[^{}\n]*\}/u.exec(tokens[i + 1]?.raw ?? "") ?? [];
        runs.push({ ...looks(), picture: { path: href, width: readTags(size).width }, text });
        break;
      }
      case "html": {
        const { raw } = token;
        const [, close, typed = ""] = /^<(\/?)([a-z][a-z0-9]*)/iu.exec(raw) ?? [];
        const name = typed.toLowerCase();
        const [, link] = (name === "a" && /\bhref\s*=\s*["']([^"']+)/iu.exec(raw)) || [];
        if (name === "br") add("\n");
        else if (raw.startsWith("<!--")) break;
        else if (!HTML.test(name) || name === "img") add(raw);
        else if (!close) opened.push({ name, look: TAGS[name] ?? (link ? { link } : {}) });
        else {
          const at = opened.findLastIndex((tag) => tag.name === name);
          if (at >= 0) opened.splice(at, 1);
        }
        break;
      }
      // The box of a point is not one of its words.
      case "checkbox":
        break;
      default:
        add(decode("text" in token && typeof token.text === "string" ? token.text : token.raw));
    }
  }
  return runs;
}

/** The runs of a line of Markdown; most have no mark and give one. */
export function inlineRuns(text: string): Run[] {
  if (!/[*_`~^[<&\\]|==|\$|:\/\/|@/u.test(text)) return plainRuns(text);
  return readRuns(readLine(text), {});
}

/** The text of runs. */
export const wordsOf = (runs: readonly Run[]): string => runs.map((run) => run.text).join("");
/** The text alone, without its marks. */
export const withoutMarks = (text: string): string => wordsOf(inlineRuns(text));

const MARKS = [
  ["code", "`", "`"],
  ["strike", "~~", "~~"],
  ["italic", "*", "*"],
  ["bold", "**", "**"],
  ["underline", "<u>", "</u>"],
  ["highlight", "==", "=="],
] as const;

/** A text in the marks of its look; the spaces around it stay outside, where Markdown wants them. */
function marked({ text, ...look }: Run): string {
  const [, before = "", words = "", after = ""] = /^(\s*)([\s\S]*?)(\s*)$/u.exec(text) ?? [];
  if (!words) return text;
  const raised = look.raised === "super" ? `^${words}^` : look.raised ? `~${words}~` : words;
  const said = MARKS.reduce(
    (inside, [name, open, close]) => (look[name] ? open + inside + close : inside),
    raised,
  );
  return before + said + after;
}

/** All that makes two runs differ for who reads them: `symbol` only says in which typeface. */
const LOOKS = [
  "bold",
  "italic",
  "strike",
  "underline",
  "highlight",
  "code",
  "raised",
  "link",
  "note",
  "reference",
] as const;

/** Runs as the Markdown they are read from; those a file cut in pieces of one look are one. */
export function markdownOf(runs: readonly Run[]): string {
  const joined: Run[] = [];
  for (const run of runs) {
    const last = joined.at(-1);
    if (last && !run.note && LOOKS.every((name) => last[name] === run[name])) last.text += run.text;
    else joined.push({ ...run });
  }
  let [written, link] = ["", ""];
  for (const { link: to = "", ...said } of joined) {
    if (to !== link) written += (link ? `](${link})` : "") + (to ? "[" : "");
    link = to;
    written += marked(said);
  }
  return link ? `${written}](${link})` : written;
}
