// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/pattern.ts — model-supplied regex patterns: JavaScript regular expressions in Unicode mode, plus the group spellings models write; replacement templates with backreferences. */
import { integerFromText } from "@elpis/common";

/** Constructs the translator refuses by name. */
export type UnsupportedConstruct =
  | "verbose-flag"
  | "inline-flag"
  | "inline-flags-position"
  | "group-syntax"
  | "atomic-group"
  | "conditional-group"
  | "comment-group"
  | "class-not-word"
  | "named-character"
  | "possessive-quantifier";

/** What a refusal is about, for a caller that words it for a person. */
type PatternRefusal =
  | { readonly kind: "construct"; readonly construct: UnsupportedConstruct; readonly token: string }
  | { readonly kind: "engine" }
  | { readonly kind: "guard"; readonly guard: "too-long" | "nested-quantifier" }
  | { readonly kind: "template-escape"; readonly token: string }
  | { readonly kind: "template-whole-match" }
  | { readonly kind: "template-end" }
  | { readonly kind: "template-group"; readonly group: number | string }
  | { readonly kind: "template-name" };

/** Invalid pattern or template: a message the model can act on, and what it is about. */
export class PatternError extends Error {
  override readonly name: string = "PatternError";
  readonly refusal: PatternRefusal;

  constructor(message: string, refusal: PatternRefusal) {
    super(message);
    this.refusal = refusal;
  }
}

/** A compiled pattern as plain data (posted to the calculation thread, which rebuilds the RegExp). */
export interface ModelPattern {
  readonly source: string;
  /** Flags without `g`. */
  readonly flags: string;
  /** Number of capturing groups, as counted by the engine. */
  readonly groups: number;
  /** Names of the named groups. */
  readonly names: readonly string[];
}

export interface PatternOptions {
  readonly ignoreCase?: boolean;
  readonly multiline?: boolean;
  readonly dotAll?: boolean;
}

/** A piece of a parsed replacement template: literal text, or a group reference (0 is the whole match). */
export type TemplatePiece = string | { readonly group: number | string };

const SYNTAX_CHARACTERS = "^$\\.*+?()[]{}|/";
const INLINE_FLAGS = /^\(\?([A-Za-z]+)\)/u;
const GROUP_PREFIX = /^\(\?([A-Za-z]*)(?:-([A-Za-z]*))?([:)])/u;
const BRACE_QUANTIFIER = /^\{\d+(?:,\d*)?\}/u;
const LEADING_BRACE_QUANTIFIER = /^\{,(\d+)\}/u;
const FLAG_OPTIONS = "ims";
const WORD = String.raw`[\p{L}\p{N}_]`;
/** Word boundaries between a letter, digit or underscore of any script and anything else (JavaScript's own `\b` is ASCII only). */
const WORD_BOUNDARY = `(?:(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`;
const NOT_WORD_BOUNDARY = `(?:(?<=${WORD})(?=${WORD})|(?<!${WORD})(?!${WORD}))`;

const CONSTRUCT_NAMES: Readonly<Record<UnsupportedConstruct, string>> = {
  "verbose-flag": "inline flag",
  "inline-flag": "inline flag",
  "inline-flags-position": "inline flags",
  "group-syntax": "group syntax",
  "atomic-group": "atomic group",
  "conditional-group": "conditional group",
  "comment-group": "comment group",
  "class-not-word": "\\W inside a character class",
  "named-character": "named character escape",
  "possessive-quantifier": "possessive quantifier",
};

function unsupported(
  construct: UnsupportedConstruct,
  token: string,
  position: number,
  advice: string,
): PatternError {
  return new PatternError(
    `unsupported construct: ${CONSTRUCT_NAMES[construct]} "${token}" at position ${position}. This tool takes a JavaScript regular expression; ${advice}`,
    { kind: "construct", construct, token },
  );
}

/** Translation state of one pattern: the output and the flags read from a leading `(?ims)`. */
interface Translation {
  out: string;
  readonly flags: Set<string>;
}

/** Leading `(?i)`, `(?m)`, `(?s)` (also combined) become flags; returns the index after them. */
function leadingFlags(src: string, t: Translation): number {
  let i = 0;
  for (;;) {
    const m = INLINE_FLAGS.exec(src.slice(i));
    if (m === null) return i;
    for (const letter of m[1] as string) {
      if (!FLAG_OPTIONS.includes(letter)) {
        if (letter === "x")
          throw unsupported("verbose-flag", "(?x)", i, "write the pattern without verbose mode.");
        throw unsupported("inline-flag", `(?${letter})`, i, "only the inline flags i, m and s are accepted.");
      }
      t.flags.add(letter);
    }
    i += m[0].length;
  }
}

/** The `(` at `i`: `(?P<n>` and `(?P=n)` spellings become JavaScript ones, unsupported groups are refused. Returns the index after what was consumed. */
function openGroup(src: string, i: number, t: Translation): number {
  const rest = src.slice(i);
  const named = /^\(\?P<([^>]*)>/u.exec(rest);
  if (named !== null) {
    t.out += `(?<${named[1] as string}>`;
    return i + named[0].length;
  }
  const backref = /^\(\?P=([^)]*)\)/u.exec(rest);
  if (backref !== null) {
    t.out += `\\k<${backref[1] as string}>`;
    return i + backref[0].length;
  }
  if (rest.startsWith("(?P"))
    throw unsupported("group-syntax", rest.slice(0, 4), i, "use (?<name>…) for a named group.");
  if (rest.startsWith("(?>"))
    throw unsupported("atomic-group", "(?>", i, "use a lookahead with a backreference or a simpler pattern.");
  if (rest.startsWith("(?("))
    throw unsupported("conditional-group", "(?(", i, "split it into two alternatives.");
  if (rest.startsWith("(?#")) throw unsupported("comment-group", "(?#", i, "remove the comment.");
  const flags = GROUP_PREFIX.exec(rest);
  if (flags !== null && flags[1] !== undefined && flags[1] !== "") {
    const [token, on, off, end] = [flags[0], flags[1], flags[2] ?? "", flags[3]];
    for (const letter of on + off)
      if (!FLAG_OPTIONS.includes(letter))
        throw unsupported("inline-flag", token, i, "only the inline flags i, m and s are accepted.");
    if (end === ")")
      throw unsupported(
        "inline-flags-position",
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
  if (!inClass && (c === "A" || c === "Z" || c === "z")) t.out += c === "A" ? "(?<![^])" : "(?![^])";
  else if (c === "w") t.out += inClass ? String.raw`\p{L}_\p{N}` : WORD;
  else if (c === "W" && inClass)
    throw unsupported("class-not-word", "\\W", i, "write [^\\p{L}\\p{N}_] outside the class.");
  else if (c === "W") t.out += String.raw`[^\p{L}\p{N}_]`;
  else if (!inClass && c === "b") t.out += WORD_BOUNDARY;
  else if (!inClass && c === "B") t.out += NOT_WORD_BOUNDARY;
  else if (c === "N" && src[i + 2] === "{")
    throw unsupported("named-character", "\\N{…}", i, "write the character itself or a \\u{…} escape.");
  else if ((c === "p" || c === "P" || c === "u") && src[i + 2] === "{" && src.indexOf("}", i + 3) > 0) {
    const end = src.indexOf("}", i + 3) + 1;
    t.out += src.slice(i, end);
    return end;
  } else if (/^[A-Za-z0-9]$/u.test(c)) t.out += `\\${c}`;
  else if (c === "-") t.out += inClass ? "\\-" : "-";
  else if (code < 0x80 && !SYNTAX_CHARACTERS.includes(c)) t.out += `\\x${code.toString(16).padStart(2, "0")}`;
  else if (code < 0x80) t.out += `\\${c}`;
  else t.out += c;
  return i + 1 + c.length;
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
  const t: Translation = { out: "", flags: new Set() };
  let i = leadingFlags(src, t);
  let quantified = false;
  while (i < src.length) {
    const c = src[i] as string;
    const wasQuantifier: boolean = quantified;
    quantified = false;
    if (c === "\\") i = escape(src, i, t, false);
    else if (c === "[") i = characterClass(src, i, t);
    else if (c === "(") i = openGroup(src, i, t);
    else if (c === "*" || c === "+" || c === "?") {
      if (wasQuantifier && c === "+")
        throw unsupported(
          "possessive-quantifier",
          src.slice(Math.max(0, i - 1), i + 1),
          i - 1,
          "use a plain quantifier.",
        );
      t.out += c;
      quantified = !(wasQuantifier && c === "?");
      i++;
    } else if (c === "{") {
      const q = BRACE_QUANTIFIER.exec(src.slice(i));
      const lead = LEADING_BRACE_QUANTIFIER.exec(src.slice(i));
      if (q !== null) {
        t.out += q[0];
        quantified = true;
        i += q[0].length;
      } else if (lead !== null) {
        t.out += `{0,${lead[1] as string}}`;
        quantified = true;
        i += lead[0].length;
      } else {
        t.out += "\\{";
        i++;
      }
    } else if (c === "}") {
      t.out += "\\}";
      i++;
    } else {
      t.out += c;
      i++;
    }
  }
  return t;
}

/** The engine's message without the `/…/flags:` part, which would show the translated source. */
function engineMessage(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  return message.replace(/^(Invalid regular expression: )\/.*\/[a-z]*: /su, "$1");
}

/** Compiles a model-supplied pattern; throws `PatternError` with the engine's message when it is invalid. */
export function compilePattern(source: string, options: PatternOptions = {}): ModelPattern {
  const t = translate(source);
  if (options.ignoreCase) t.flags.add("i");
  if (options.multiline) t.flags.add("m");
  if (options.dotAll) t.flags.add("s");
  const flags = `${[...t.flags].sort().join("")}u`;
  let probe: RegExpExecArray | null;
  try {
    new RegExp(t.out, flags);
    // The empty alternative comes first, so the model's pattern is compiled (to count its groups) but never run here.
    probe = new RegExp(`|(?:${t.out})`, flags).exec("");
  } catch (e) {
    throw new PatternError(engineMessage(e), { kind: "engine" });
  }
  return {
    source: t.out,
    flags,
    groups: (probe?.length ?? 1) - 1,
    names: Object.keys(probe?.groups ?? {}),
  };
}

/** The global RegExp of a compiled pattern (fresh, so `lastIndex` is private to the caller). */
export function toRegExp(p: ModelPattern): RegExp {
  return new RegExp(p.source, `${p.flags}g`);
}

/** A predicate: does the pattern match anywhere in a text (never on an empty match between the two halves of a surrogate pair)? */
export function matcher(p: ModelPattern): (text: string) => boolean {
  const re = toRegExp(p);
  return (text) => {
    re.lastIndex = 0;
    for (let m = re.exec(text); m !== null; m = re.exec(text)) {
      if (m[0] !== "" || !insidePair(text, m.index)) return true;
      re.lastIndex = m.index + 1;
    }
    return false;
  };
}

const TEMPLATE_ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", "\\": "\\" };

function groupReference(index: number, at: number, p: Pick<ModelPattern, "groups">): TemplatePiece {
  if (index > p.groups)
    throw new PatternError(`invalid group reference ${index} at position ${at}`, {
      kind: "template-group",
      group: index,
    });
  return { group: index };
}

/** `\g<name>` or `\g<N>` at `i`: the reference and the index after it. */
function namedReference(
  repl: string,
  i: number,
  p: Pick<ModelPattern, "groups" | "names">,
): [TemplatePiece, number] {
  const syntax: PatternRefusal = { kind: "template-name" };
  if (repl[i + 2] !== "<") throw new PatternError(`missing < at position ${i + 2}`, syntax);
  const end = repl.indexOf(">", i + 3);
  if (end < 0) throw new PatternError(`missing >, unterminated name at position ${i + 3}`, syntax);
  const name = repl.slice(i + 3, end);
  if (name === "") throw new PatternError(`missing group name at position ${i + 3}`, syntax);
  const index = integerFromText(name, { trim: false, sign: "none", unbounded: true });
  if (index !== undefined) return [groupReference(index, i + 3, p), end + 1];
  if (!p.names.includes(name))
    throw new PatternError(`unknown group name '${name}'`, { kind: "template-group", group: name });
  return [{ group: name }, end + 1];
}

/** Parses a replacement: `\1`, `\g<name>`, `\g<N>`, `\g<0>` are the references; `\n \t \r \\` the only other escapes; `$` is always a literal dollar. */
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
    if (e === undefined)
      throw new PatternError(`bad escape (end of pattern) at position ${i}`, { kind: "template-end" });
    if (e === "g") {
      const [piece, next] = namedReference(repl, i, p);
      flush();
      pieces.push(piece);
      i = next;
    } else if (e === "0") {
      throw new PatternError(`\\0 is not supported at position ${i}; use \\g<0> for the whole match`, {
        kind: "template-whole-match",
      });
    } else if (/^[1-9]$/u.test(e)) {
      const digits = /^[0-9]{1,2}/u.exec(repl.slice(i + 1)) as RegExpExecArray;
      flush();
      pieces.push(groupReference(Number(digits[0]), i + 1, p));
      i += 1 + digits[0].length;
    } else if (TEMPLATE_ESCAPES[e] !== undefined) {
      literal += TEMPLATE_ESCAPES[e];
      i += 2;
    } else
      throw new PatternError(`bad escape \\${e} at position ${i}`, {
        kind: "template-escape",
        token: `\\${e}`,
      });
  }
  flush();
  return pieces;
}

/** An index between the two halves of a surrogate pair, where V8 can report an empty match of a lookaround-only pattern such as \B (the standard scan never stops there). */
function insidePair(text: string, i: number): boolean {
  const low = text.charCodeAt(i);
  const high = text.charCodeAt(i - 1);
  return low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff;
}

/** Every match of the pattern in `text`, in order (a fresh RegExp), never an empty one between the two halves of a surrogate pair. */
export function* matches(p: ModelPattern, text: string): Generator<RegExpExecArray> {
  for (const m of text.matchAll(toRegExp(p))) if (m[0] !== "" || !insidePair(text, m.index)) yield m;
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
  for (const m of matches(p, text)) {
    out += text.slice(pos, m.index);
    for (const piece of pieces) {
      if (typeof piece === "string") out += piece;
      else out += (typeof piece.group === "number" ? m[piece.group] : m.groups?.[piece.group]) ?? "";
    }
    pos = m.index + m[0].length;
    n++;
    if (count > 0 && n >= count) break;
  }
  return [out + text.slice(pos), n];
}

/** A literal text as a pattern fragment (Unicode mode: only syntax characters are escaped; `RegExp.escape` is not in the project's ES2024 lib). */
export function escapeLiteral(s: string): string {
  return s.replace(/[\\^$.*+?()[\]{}|/]/gu, "\\$&");
}
