// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/pattern.ts — model-supplied regex patterns: JavaScript regular expressions in Unicode mode, plus the Python spellings models write; Python-style replacement templates. */

/** Invalid pattern or template: a message the model can act on. */
export class PatternError extends Error {
  override readonly name: string = "PatternError";
}

/** A compiled pattern as plain data (posted to the calculation thread, which rebuilds the RegExp). */
export interface ModelPattern {
  readonly source: string;
  /** Flags without `g` (always contains `u`). */
  readonly flags: string;
  /** Number of capturing groups. */
  readonly groups: number;
  /** Named group to its group number. */
  readonly names: ReadonlyMap<string, number>;
}

export interface PatternOptions {
  readonly ignoreCase?: boolean;
  readonly multiline?: boolean;
  readonly dotAll?: boolean;
}

/** A piece of a parsed replacement template: literal text, or the number of a group (0 is the whole match). */
export type TemplatePiece = string | number;

const SYNTAX_CHARACTERS = "^$\\.*+?()[]{}|/";
const GROUP_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;
const INLINE_FLAGS = /^\(\?([A-Za-z]+)\)/u;
const GROUP_PREFIX = /^\(\?([A-Za-z]*)(?:-([A-Za-z]*))?([:)])/u;
const BRACE_QUANTIFIER = /^\{\d+(?:,\d*)?\}/u;
const PY_FLAG_OPTIONS: Readonly<Record<string, string>> = { i: "i", m: "m", s: "s" };

function unsupported(construct: string, token: string, position: number, advice: string): PatternError {
  return new PatternError(
    `unsupported Python-only construct: ${construct} "${token}" at position ${position}. This tool takes a JavaScript regular expression (Unicode mode); ${advice}`,
  );
}

function hexEscape(code: number): string {
  return `\\x${code.toString(16).padStart(2, "0")}`;
}

/** Translation state of one pattern: output, group numbering and the flags read from a leading `(?ims)`. */
interface Translation {
  out: string;
  groups: number;
  readonly names: Map<string, number>;
  readonly flags: Set<string>;
}

/** Leading `(?i)`, `(?m)`, `(?s)` (also combined) become flags; returns the index after them. */
function leadingFlags(src: string, t: Translation): number {
  let i = 0;
  for (;;) {
    const m = INLINE_FLAGS.exec(src.slice(i));
    if (m === null) return i;
    for (const letter of m[1] as string) {
      const flag = PY_FLAG_OPTIONS[letter];
      if (flag === undefined) {
        const advice =
          letter === "x"
            ? "write the pattern without verbose mode."
            : "only the inline flags i, m and s are accepted.";
        throw unsupported("inline flag", `(?${letter})`, i, advice);
      }
      t.flags.add(flag);
    }
    i += m[0].length;
  }
}

/** The `(` at `i`: group syntax. Returns the index after what was consumed. */
function openGroup(src: string, i: number, t: Translation): number {
  const rest = src.slice(i);
  if (!rest.startsWith("(?")) {
    t.groups += 1;
    t.out += "(";
    return i + 1;
  }
  const named = /^\(\?P<([^>]*)>/u.exec(rest) ?? /^\(\?<([^=!>][^>]*)>/u.exec(rest);
  if (named !== null) {
    const name = named[1] as string;
    if (!GROUP_NAME.test(name)) throw new PatternError(`invalid group name "${name}" at position ${i}`);
    t.groups += 1;
    t.names.set(name, t.groups);
    t.out += `(?<${name}>`;
    return i + named[0].length;
  }
  const backref = /^\(\?P=([^)]*)\)/u.exec(rest);
  if (backref !== null) {
    const name = backref[1] as string;
    if (!GROUP_NAME.test(name)) throw new PatternError(`invalid group name "${name}" at position ${i}`);
    t.out += `\\k<${name}>`;
    return i + backref[0].length;
  }
  if (rest.startsWith("(?P")) {
    throw unsupported("group syntax", rest.slice(0, 4), i, "use (?<name>…) for a named group.");
  }
  if (rest.startsWith("(?>"))
    throw unsupported("atomic group", "(?>", i, "use a lookahead with a backreference or a simpler pattern.");
  if (rest.startsWith("(?("))
    throw unsupported("conditional group", "(?(", i, "split it into two alternatives.");
  if (rest.startsWith("(?#")) throw unsupported("comment group", "(?#", i, "remove the comment.");
  const flags = GROUP_PREFIX.exec(rest);
  if (flags !== null && flags[1] !== undefined && flags[1] !== "") {
    const [token, on, off, end] = [flags[0], flags[1], flags[2] ?? "", flags[3]];
    for (const letter of on + off)
      if (PY_FLAG_OPTIONS[letter] === undefined)
        throw unsupported("inline flag", token, i, "only the inline flags i, m and s are accepted.");
    if (end === ")")
      throw unsupported(
        "inline flags",
        token,
        i,
        "they are only accepted at the very start of the pattern, or scoped as (?i:…).",
      );
  }
  t.out += "(";
  return i + 1;
}

/** An escape outside or inside a class; returns the index after it. */
function escape(src: string, i: number, t: Translation, inClass: boolean): number {
  if (i + 1 >= src.length) {
    t.out += "\\";
    return i + 1;
  }
  const code = src.codePointAt(i + 1) as number;
  const c = String.fromCodePoint(code);
  const width = c.length;
  if (!inClass && c === "A") t.out += "(?<![^])";
  else if (!inClass && c === "Z") t.out += "(?![^])";
  else if (c === "N" && src[i + 2] === "{")
    throw unsupported(
      "named character escape",
      "\\N{…}",
      i,
      "write the character itself or a \\u{…} escape.",
    );
  else if ((c === "p" || c === "P" || c === "u") && src[i + 2] === "{" && src.indexOf("}", i + 3) > 0) {
    const end = src.indexOf("}", i + 3) + 1;
    t.out += src.slice(i, end);
    return end;
  } else if (/^[A-Za-z0-9]$/u.test(c)) t.out += `\\${c}`;
  else if (c === "-") t.out += inClass ? "\\-" : "-";
  else if (code < 0x80 && !SYNTAX_CHARACTERS.includes(c)) t.out += hexEscape(code);
  else if (code < 0x80) t.out += `\\${c}`;
  else t.out += c;
  return i + 1 + width;
}

/** The `[` at `i`: a class up to its closing `]`; returns the index after it. */
function characterClass(src: string, i: number, t: Translation): number {
  t.out += "[";
  let j = i + 1;
  if (src[j] === "^") {
    t.out += "^";
    j++;
  }
  while (j < src.length) {
    const c = src[j] as string;
    if (c === "]") {
      t.out += "]";
      return j + 1;
    }
    if (c === "\\") j = escape(src, j, t, true);
    else {
      t.out += c;
      j++;
    }
  }
  return j;
}

function translate(src: string): Translation {
  const t: Translation = { out: "", groups: 0, names: new Map(), flags: new Set() };
  let i = leadingFlags(src, t);
  let quantified = false;
  while (i < src.length) {
    const c = src[i] as string;
    const wasQuantifier = quantified;
    quantified = false;
    if (c === "\\") i = escape(src, i, t, false);
    else if (c === "[") i = characterClass(src, i, t);
    else if (c === "(") i = openGroup(src, i, t);
    else if (c === "*" || c === "+" || c === "?") {
      if (wasQuantifier && c === "+")
        throw unsupported(
          "possessive quantifier",
          src.slice(Math.max(0, i - 1), i + 1),
          i - 1,
          "use a plain quantifier.",
        );
      t.out += c;
      quantified = !(wasQuantifier && c === "?");
      i++;
    } else if (c === "{") {
      const q = BRACE_QUANTIFIER.exec(src.slice(i));
      if (q !== null) {
        t.out += q[0];
        quantified = true;
        i += q[0].length;
      } else {
        t.out += "\\{";
        i++;
      }
    } else if (c === "}" || c === "]") {
      t.out += `\\${c}`;
      i++;
    } else {
      t.out += c;
      i++;
    }
  }
  return t;
}

/** Compiles a model-supplied pattern; throws `PatternError` with the engine's message when it is invalid. */
export function compilePattern(source: string, options: PatternOptions = {}): ModelPattern {
  const t = translate(source);
  if (options.ignoreCase) t.flags.add("i");
  if (options.multiline) t.flags.add("m");
  if (options.dotAll) t.flags.add("s");
  const flags = `${[...t.flags].sort().join("")}u`;
  try {
    new RegExp(t.out, flags);
  } catch (e) {
    throw new PatternError(e instanceof Error ? e.message : String(e));
  }
  return { source: t.out, flags, groups: t.groups, names: t.names };
}

/** An already built RegExp (compiled elsewhere, with its own dialect) as plain data for the calculation thread. */
export function fromRegExp(re: RegExp): ModelPattern {
  return { source: re.source, flags: re.flags.replace("g", ""), groups: 0, names: new Map() };
}

/** The global RegExp of a compiled pattern (fresh, so `lastIndex` is private to the caller). */
export function toRegExp(p: ModelPattern): RegExp {
  return new RegExp(p.source, `${p.flags}g`);
}

/** First match at or after `from`, or null. */
export function search(p: ModelPattern, text: string, from = 0): RegExpExecArray | null {
  const re = toRegExp(p);
  re.lastIndex = from;
  return re.exec(text);
}

/** Every match in order; after an empty match the search resumes one code point further. */
export function* findAll(p: ModelPattern, text: string): Generator<RegExpExecArray> {
  const re = toRegExp(p);
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    yield m;
    if (m[0] === "") re.lastIndex += (text.codePointAt(re.lastIndex) ?? 0) > 0xffff ? 2 : 1;
  }
}

/** A predicate: does the pattern match anywhere in a text? */
export function matcher(p: ModelPattern): (text: string) => boolean {
  const re = new RegExp(p.source, p.flags);
  return (text) => re.test(text);
}

const TEMPLATE_ESCAPES: Readonly<Record<string, string>> = {
  a: "\x07",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
};
const DIGIT = /^[0-9]$/u;
const OCTAL = /^[0-7]$/u;

function groupPiece(index: number, at: number, p: Pick<ModelPattern, "groups">): number {
  if (index > p.groups) throw new PatternError(`invalid group reference ${index} at position ${at}`);
  return index;
}

/** `\g<name>`, `\g<N>`: the group's number. */
function namedReference(
  repl: string,
  i: number,
  p: Pick<ModelPattern, "groups" | "names">,
): [number, number] {
  if (repl[i + 2] !== "<") throw new PatternError(`missing < at position ${i + 2}`);
  const end = repl.indexOf(">", i + 3);
  if (end < 0) throw new PatternError(`missing >, unterminated name at position ${i + 3}`);
  const name = repl.slice(i + 3, end);
  if (name === "") throw new PatternError(`missing group name at position ${i + 3}`);
  if (/^[0-9]+$/u.test(name)) return [groupPiece(Number(name), i + 3, p), end + 1];
  const index = p.names.get(name);
  if (index === undefined) throw new PatternError(`unknown group name '${name}'`);
  return [index, end + 1];
}

/** `\0`, `\012`: an octal escape, `\1`…`\99`: a group number. Returns the piece and the next index. */
function numericEscape(repl: string, i: number, p: Pick<ModelPattern, "groups">): [TemplatePiece, number] {
  const first = repl[i + 1] as string;
  const second = repl[i + 2] ?? "";
  const third = repl[i + 3] ?? "";
  if (first === "0") {
    let digits = "";
    if (OCTAL.test(second)) digits += second;
    if (digits !== "" && OCTAL.test(third)) digits += third;
    return [String.fromCodePoint(parseInt(`0${digits}`, 8) & 0xff), i + 2 + digits.length];
  }
  if (DIGIT.test(second)) {
    if (OCTAL.test(first) && OCTAL.test(second) && OCTAL.test(third)) {
      const value = parseInt(`${first}${second}${third}`, 8);
      if (value > 0o377)
        throw new PatternError(`octal escape value \\${first}${second}${third} outside of range 0-0o377`);
      return [String.fromCodePoint(value), i + 4];
    }
    return [groupPiece(Number(`${first}${second}`), i + 1, p), i + 3];
  }
  return [groupPiece(Number(first), i + 1, p), i + 2];
}

/** Parses a Python-style replacement: `\1`, `\g<name>`, `\g<1>`, `\g<0>`, `\n` and friends; `$` is an ordinary character. */
export function parseTemplate(repl: string, p: Pick<ModelPattern, "groups" | "names">): TemplatePiece[] {
  const pieces: TemplatePiece[] = [];
  let literal = "";
  const flush = (): void => {
    if (literal !== "") pieces.push(literal);
    literal = "";
  };
  let i = 0;
  while (i < repl.length) {
    const c = repl[i] as string;
    if (c !== "\\") {
      literal += c;
      i++;
      continue;
    }
    const e = repl[i + 1];
    if (e === undefined) throw new PatternError(`bad escape (end of pattern) at position ${i}`);
    if (e === "g") {
      const [index, next] = namedReference(repl, i, p);
      flush();
      pieces.push(index);
      i = next;
    } else if (DIGIT.test(e)) {
      const [piece, next] = numericEscape(repl, i, p);
      if (typeof piece === "number") {
        flush();
        pieces.push(piece);
      } else literal += piece;
      i = next;
    } else if (TEMPLATE_ESCAPES[e] !== undefined) {
      literal += TEMPLATE_ESCAPES[e];
      i += 2;
    } else if (/^[A-Za-z]$/u.test(e)) throw new PatternError(`bad escape \\${e} at position ${i}`);
    else {
      literal += `\\${e}`;
      i += 2;
    }
  }
  flush();
  return pieces;
}

/** Replaces the first `count` matches (all when 0) with the parsed template; the text and the number of replacements. */
export function substitute(
  p: ModelPattern,
  pieces: readonly TemplatePiece[],
  text: string,
  count = 0,
): [string, number] {
  let out = "";
  let pos = 0;
  let n = 0;
  for (const m of findAll(p, text)) {
    out += text.slice(pos, m.index);
    for (const piece of pieces) out += typeof piece === "string" ? piece : (m[piece] ?? "");
    pos = m.index + m[0].length;
    n++;
    if (count > 0 && n >= count) break;
  }
  return [out + text.slice(pos), n];
}

/** A literal text as a pattern fragment (Unicode mode: only syntax characters are escaped). */
export function escapeLiteral(s: string): string {
  return s.replace(/[\\^$.*+?()[\]{}|/]/gu, "\\$&");
}

const WORD = "[\\p{L}\\p{N}_]";
/** A boundary between a word character (Unicode letter, digit, underscore) and anything else, for the ASCII-only `\b` of JavaScript. */
const WORD_BOUNDARY = `(?:(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`;

/** `name` between two word boundaries (Unicode-aware). */
export function wholeWordPattern(name: string): ModelPattern {
  return compilePattern(`${WORD_BOUNDARY}${escapeLiteral(name)}${WORD_BOUNDARY}`);
}
