// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/block-end.ts — repairs the unfinished end of the active block's displayed text (Markdown markers without close) before parsing. */
import { log } from "../../../platform/log";

const BLANK = /\s/;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const TAG_LIMIT = 300;
const DESTINATION_LIMIT = 2000;
const CREDIT_DESTINATIONS = 40000;
const TURNS_MAX = 6;
const PASSES_MAX = 8;
const TAG =
  /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/y;
const AUTOLINK = /<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>/y;
const EMAIL = /<[^\s<>@]+@[A-Za-z0-9.-]+>/y;
const URL_START = /^(?:(?:https?|ftp):\/\/|www\.)/i;
const KNOWN_TAGS = new Set(
  "div span img table thead tbody section article details summary svg script style iframe button input form strong code pre blockquote video audio figure textarea select label".split(
    " ",
  ),
);
const TAG_WITHOUT_SPACE = /^<\/?[A-Za-z][^\s<>]*$/;
const TAG_WITH_ATTRIBUTE = /^<\/?[A-Za-z][A-Za-z0-9-]*[ \t]+[^<>\n]*=[^<>\n]*$/;
const UNFINISHED_DESTINATION = /^\s*\S*(?:\s+["'(][^\n]*)?$/;
const HR_LINE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const BARE_REST = /^(?:#{1,6}|-{1,2}|`{1,2}|~{1,2})$/;
const CHECKBOX_CELL = /^\[[ xX]\](?:\s+|$)/;
const BULLET_REST = /^(?:[-+*]|\d{1,3}[.)])$/;
const LONG_NUMBER = /^\s*\d{4,}[.)]\s*$/;
const DELIMITER = /^ {0,3}(?:\| *)?:?-+:? *(?:\| *:?-+:? *)*(?:\| *)?$/;
const PARTIAL_DELIMITER = /^[ \t|:-]*$/;

interface Delimiter {
  char: number;
  pos: number;
  end: number;
  orig: number;
  rest: number;
  opens: boolean;
  closed: boolean;
  active: boolean;
  word: boolean;
  punct: boolean;
}

interface Sweep {
  cut: string | null;
  closings: string;
}

interface Prefix {
  skip: number;
  list: boolean;
  title: boolean;
  citation: boolean;
  indent: number;
}

interface Lines {
  starts: number[];
  ends: number[];
  empty: boolean[];
  para: number[];
  fence: boolean;
}

/** Text to display for an active block: its unfinished end is closed or hidden, the rest is rendered as is. */
export function repairBlockEnd(text: string): string {
  try {
    let current = text;
    for (let pass = 0; pass < PASSES_MAX; pass++) {
      const next = repair(current);
      if (next === current) break;
      current = next;
    }
    return current;
  } catch (err) {
    log.warnThrottled("block-end", "[chat] block end repair failed, text kept", err);
    return text;
  }
}

function isBlank(c: number): boolean {
  return c === 32 || c === 9;
}

function usefulEnd(text: string): number {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) <= 32) end--;
  return end;
}

/** 0: edge or blank, 1: punctuation or symbol, 2: word character (the tilde is not punctuation). */
function classe(c: string): number {
  if (c === "" || BLANK.test(c)) return 0;
  if (c !== "~" && PUNCTUATION.test(c)) return 1;
  return 2;
}

function charBefore(t: string, pos: number): string {
  if (pos <= 0) return "";
  const b = t.charCodeAt(pos - 1);
  if (b >= 0xdc00 && b <= 0xdfff && pos >= 2) {
    const h = t.charCodeAt(pos - 2);
    if (h >= 0xd800 && h <= 0xdbff) return t.slice(pos - 2, pos);
  }
  return t.charAt(pos - 1);
}

function charAfter(t: string, pos: number): string {
  return pos >= t.length ? "" : String.fromCodePoint(t.codePointAt(pos) ?? 32);
}

function asciiPunctuation(c: number): boolean {
  return (c >= 33 && c <= 47) || (c >= 58 && c <= 64) || (c >= 91 && c <= 96) || (c >= 123 && c <= 126);
}

function isLetter(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

/** Split into lines up to the last useful character, with the start of each line's paragraph and the state of the fences. */
function read(text: string, end: number): Lines {
  const starts: number[] = [];
  const ends: number[] = [];
  const empty: boolean[] = [];
  const para: number[] = [];
  let current = 0;
  let fenceChar = 0;
  let fenceLong = 0;
  let a = 0;
  while (a < end) {
    const nl = text.indexOf("\n", a);
    const b = nl < 0 || nl > end ? end : nl;
    const e = b > a && text.charCodeAt(b - 1) === 13 ? b - 1 : b;
    let i = a;
    while (i < e && isBlank(text.charCodeAt(i))) i++;
    const k = starts.length;
    starts.push(a);
    ends.push(e);
    empty.push(i === e);
    const c = i < e ? text.charCodeAt(i) : 0;
    if (c === 96 || c === 126) {
      let j = i;
      while (j < e && text.charCodeAt(j) === c) j++;
      const length = j - i;
      if (length >= 3) {
        if (fenceChar === 0) {
          const rest = text.indexOf("`", j);
          if (c === 126 || rest < 0 || rest >= e) {
            fenceChar = c;
            fenceLong = length;
            current = k + 1;
          }
        } else if (c === fenceChar && length >= fenceLong && text.slice(j, e).trim() === "") {
          fenceChar = 0;
          current = k + 1;
        }
        para.push(current);
        a = b + 1;
        continue;
      }
    }
    if (fenceChar === 0 && i === e) current = k + 1;
    para.push(current);
    a = b + 1;
  }
  return { starts, ends, empty, para, fence: fenceChar !== 0 };
}

/** Line-start containers (quote, bullets, numbers, heading): number of characters that are not text. */
function prefix(ln: string): Prefix {
  const n = ln.length;
  let i = 0;
  let list = false;
  let title = false;
  let citation = false;
  let indent = -1;
  for (;;) {
    let b = i;
    let width = 0;
    while (b < n && isBlank(ln.charCodeAt(b))) width += ln.charCodeAt(b++) === 9 ? 4 : 1;
    if (indent < 0) indent = width;
    const c = ln.charCodeAt(b);
    if (c === 62) {
      citation = true;
      i = b + 1;
      if (isBlank(ln.charCodeAt(i))) i++;
      continue;
    }
    if ((c === 45 || c === 43 || c === 42) && (b + 1 >= n || isBlank(ln.charCodeAt(b + 1)))) {
      list = true;
      i = b + 1;
      while (i < n && isBlank(ln.charCodeAt(i))) i++;
      continue;
    }
    if (isDigit(c)) {
      let j = b;
      while (j < n && j - b < 9 && isDigit(ln.charCodeAt(j))) j++;
      const m = ln.charCodeAt(j);
      if ((m === 46 || m === 41) && (j + 1 >= n || isBlank(ln.charCodeAt(j + 1)))) {
        list = true;
        i = j + 1;
        while (i < n && isBlank(ln.charCodeAt(i))) i++;
        continue;
      }
    }
    if (c === 35) {
      let j = b;
      while (j < n && ln.charCodeAt(j) === 35) j++;
      if (j - b <= 6 && (j >= n || isBlank(ln.charCodeAt(j)))) {
        title = true;
        i = j;
        while (i < n && isBlank(ln.charCodeAt(i))) i++;
        break;
      }
    }
    if (!list && !citation) i = b;
    break;
  }
  return { skip: i, list, title, citation, indent: Math.max(indent, 0) };
}

/** Line made only of a block marker with no content (heading, bullet, number, quote, backticks or tildes). */
function bareMarker(ln: string): boolean {
  if (LONG_NUMBER.test(ln)) return false;
  const p = prefix(ln);
  if (p.title) return ln.slice(p.skip).trim() === "";
  if (p.list || p.citation) {
    const rest = ln.slice(p.skip).replace(CHECKBOX_CELL, "").trim();
    return rest === "" || BARE_REST.test(rest) || BULLET_REST.test(rest);
  }
  return BARE_REST.test(ln.trim());
}

function isFenceLine(ln: string): boolean {
  const t = ln.trimStart();
  return t.startsWith("```") || t.startsWith("~~~");
}

function startsWith(ln: string, char: string): boolean {
  return ln.trimStart().startsWith(char);
}

function escapedPipe(ln: string, k: number): boolean {
  let n = 0;
  while (k - 1 - n >= 0 && ln.charCodeAt(k - 1 - n) === 92) n++;
  return n % 2 === 1;
}

/** Number of cells of a table line (unescaped pipes, edge pipe ignored). */
function countCells(ln: string): number {
  const cells: string[] = [];
  let start = 0;
  for (let k = 0; k < ln.length; k++) {
    if (ln.charCodeAt(k) === 124 && !escapedPipe(ln, k)) {
      cells.push(ln.slice(start, k));
      start = k + 1;
    }
  }
  cells.push(ln.slice(start));
  if (cells[0]?.trim() === "") cells.shift();
  if (cells.length > 0 && cells[cells.length - 1]?.trim() === "") cells.pop();
  return cells.length;
}

function lastPipe(ln: string): number {
  for (let k = ln.length - 1; k >= 0; k--) if (ln.charCodeAt(k) === 124 && !escapedPipe(ln, k)) return k;
  return -1;
}

function repair(text: string): string {
  const end = usefulEnd(text);
  if (end === 0) return text;
  const queue = text.slice(end);
  if (queue.indexOf("\n") !== queue.lastIndexOf("\n")) return text;
  const lines = read(text, end);
  if (lines.fence || lines.starts.length === 0) return text;
  const line = (k: number): string => text.slice(lines.starts[k] ?? 0, lines.ends[k] ?? 0);
  const plain = (k: number): string => {
    let j = k - 1;
    while (j >= 0 && lines.empty[j]) j--;
    if (j < 0) return "";
    return text.slice(0, lines.ends[j] ?? 0) + (j < k - 1 ? "\n\n" : "");
  };
  let l = lines.starts.length - 1;
  let cut = false;
  while (l >= 0 && bareMarker(line(l))) {
    cut = true;
    l--;
    while (l >= 0 && lines.empty[l]) l--;
  }
  if (l < 0) return "";
  if (cut && lines.empty[l + 1]) return text.slice(0, lines.ends[l] ?? 0) + "\n\n";
  const t = cut ? plain(l + 1) : text;
  const was = cut ? (lines.ends[l] ?? 0) : end;
  const ln = line(l);
  if (isFenceLine(ln) || HR_LINE.test(ln)) return t;
  if (startsWith(ln, "|")) {
    const r = table(text, t, was, lines, l, line, plain);
    if (r !== undefined) return r;
  }
  const start = contextStart(lines, l, line);
  if (start === null) return t;
  return applyInline(t, was, start);
}

/** Table in progress: repaired text, or `undefined` if the block is not (or no longer) a pending table. */
function table(
  text: string,
  t: string,
  was: number,
  lines: Lines,
  l: number,
  line: (k: number) => string,
  plain: (k: number) => string,
): string | undefined {
  const floor = lines.para[l] ?? 0;
  let s = l;
  while (s - 1 >= floor && startsWith(line(s - 1), "|")) s--;
  if (s === l) return plain(s);
  const header = line(s);
  const delim = line(s + 1);
  const nh = countCells(header);
  const valid = DELIMITER.test(delim) && countCells(delim) === nh;
  if (!valid) {
    const finished = was < text.length && text.indexOf("\n", was) >= 0;
    if (l === s + 1 && !finished && PARTIAL_DELIMITER.test(delim) && countCells(delim) <= nh) return plain(s);
    return undefined;
  }
  if (l === s + 1) return t;
  const ln = line(l);
  const nu = ln.trim();
  if (nu === "|") return plain(l);
  if (nu.endsWith("|") && !escapedPipe(nu, nu.length - 1)) return t;
  const q = lastPipe(ln);
  return applyInline(t, was, (lines.starts[l] ?? 0) + q + 1);
}

/** Start (in the text) of the inline content of the last paragraph or item, or `null` if nothing to repair. */
function contextStart(lines: Lines, l: number, line: (k: number) => string): number | null {
  const floor = lines.para[l] ?? 0;
  const infos = new Map<number, Prefix>();
  const info = (k: number): Prefix => {
    let p = infos.get(k);
    if (!p) {
      p = prefix(line(k));
      infos.set(k, p);
    }
    return p;
  };
  const withoutText = (k: number): boolean => {
    const ln = line(k);
    const p = info(k);
    return HR_LINE.test(ln) || (!p.title && HR_LINE.test(ln.slice(p.skip))) || isFenceLine(ln);
  };
  let s = l;
  while (s > floor) {
    const here = info(s);
    if (here.list || here.title || (here.citation && !info(s - 1).citation) || withoutText(s)) break;
    if (info(s - 1).title || withoutText(s - 1) || startsWith(line(s - 1), "|")) break;
    s--;
  }
  if (withoutText(s)) return null;
  const p = info(s);
  if (!p.list && !p.title && !p.citation && p.indent >= 4) return null;
  return (lines.starts[s] ?? 0) + p.skip;
}

function applyInline(t: string, was: number, start: number): string {
  if (start >= was) return t;
  const ctx = t.slice(start, was);
  const r = repairInline(ctx);
  return r === null ? t : t.slice(0, start) + r + t.slice(was);
}

/** Repaired inline content, or `null` if there is nothing to change. */
function repairInline(ctx: string): string | null {
  let current = ctx;
  let modified = false;
  for (let turn = 0; turn < TURNS_MAX; turn++) {
    const r = sweep(current);
    if (r.cut !== null) {
      current = r.cut;
      modified = true;
      continue;
    }
    if (r.closings === "") return modified ? current.trimEnd() : null;
    return current.trimEnd() + r.closings;
  }
  return null;
}

function codeClosing(t: string, since: number, length: number, failures: Set<number>): number {
  if (failures.has(length)) return -1;
  const n = t.length;
  let k = since;
  for (;;) {
    k = t.indexOf("`", k);
    if (k < 0) {
      failures.add(length);
      return -1;
    }
    let j = k;
    while (j < n && t.charCodeAt(j) === 96) j++;
    if (j - k === length) return k;
    k = j;
  }
}

function closeDestination(t: string, since: number, credit: { rest: number }): number {
  const end = Math.min(t.length, since + DESTINATION_LIMIT, since + credit.rest);
  let prof = 1;
  for (let k = since; k < end; k++) {
    const c = t.charCodeAt(k);
    if (c === 92) k++;
    else if (c === 40) prof++;
    else if (c === 41 && --prof === 0) {
      credit.rest -= k + 1 - since;
      return k + 1;
    }
  }
  credit.rest -= Math.max(end - since, 0);
  return -1;
}

/** End (excluded) of a tag or a complete autolink at `i`, -2 for an unfinished tag to hide, -1 otherwise. */
function tag(t: string, i: number): number {
  if (t.length - i <= 2 && /^<\/?$/.test(t.slice(i))) return classe(charBefore(t, i)) === 2 ? -1 : -2;
  const c = t.charCodeAt(i + 1);
  if (!(isLetter(c) || (c === 47 && isLetter(t.charCodeAt(i + 2))))) return -1;
  const slice = t.slice(i, i + TAG_LIMIT + 1);
  for (const re of [TAG, AUTOLINK, EMAIL]) {
    re.lastIndex = 0;
    const m = re.exec(slice);
    if (m) return i + m[0].length;
  }
  if (slice.length > TAG_LIMIT || slice.includes(">")) return -1;
  if (classe(charBefore(t, i)) === 2) return -1;
  if (TAG_WITHOUT_SPACE.test(slice) || TAG_WITH_ATTRIBUTE.test(slice)) return -2;
  const name = /^<\/?([A-Za-z][A-Za-z0-9-]*)[ \t]/.exec(slice)?.[1];
  return name && KNOWN_TAGS.has(name.toLowerCase()) && !slice.includes("\n") ? -2 : -1;
}

/** End of a bare address (http, https, ftp, www) starting at `i`, without the punctuation and the final markers; -1 otherwise. */
function urlEnd(t: string, i: number): number {
  if (i > 0 && classe(charBefore(t, i)) === 2) return -1;
  if (!URL_START.test(t.slice(i, i + 8))) return -1;
  let j = i;
  const n = t.length;
  while (j < n) {
    const c = t.charCodeAt(j);
    if (c <= 32 || c === 60 || c === 93) break;
    j++;
  }
  while (j > i && "?!.,:;*_'\"~)".includes(t.charAt(j - 1))) j--;
  return Math.max(j, i + 1);
}

function sweep(t: string): Sweep {
  const n = t.length;
  const delims: Delimiter[] = [];
  const hooks: number[] = [];
  const failures = new Set<number>();
  const credit = { rest: CREDIT_DESTINATIONS };
  let code = -1;
  let longCode = 0;
  let trailingBackslash = false;
  let i = 0;
  while (i < n && code < 0) {
    const c = t.charCodeAt(i);
    if (c === 92) {
      if (i + 1 >= n) trailingBackslash = true;
      i += i + 1 < n && asciiPunctuation(t.charCodeAt(i + 1)) ? 2 : 1;
    } else if (c === 96) {
      let j = i + 1;
      while (j < n && t.charCodeAt(j) === 96) j++;
      const f = codeClosing(t, j, j - i, failures);
      if (f >= 0) i = f + (j - i);
      else if (j >= n) return { cut: t.slice(0, i), closings: "" };
      else if (!BLANK.test(charAfter(t, j))) {
        code = i;
        longCode = j - i;
      } else i = j;
    } else if (c === 42 || c === 95 || c === 126) {
      let j = i + 1;
      while (j < n && t.charCodeAt(j) === c) j++;
      if (c !== 126 || j - i === 2) {
        const pc = classe(charBefore(t, i));
        const nc = classe(charAfter(t, j));
        const bar = c === 126;
        const left = nc !== 0 && (bar || nc !== 1 || pc !== 2);
        const right = pc !== 0 && (bar || pc !== 1 || nc !== 2);
        const underlined = c === 95;
        delims.push({
          char: c,
          pos: i,
          end: j,
          orig: j - i,
          rest: j - i,
          opens: underlined ? left && (!right || pc === 1) : left,
          closed: underlined ? right && (!left || nc === 1) : right,
          active: true,
          word: pc === 2,
          punct: pc === 1,
        });
      }
      i = j;
    } else if (c === 60) {
      const b = tag(t, i);
      if (b === -2) return { cut: t.slice(0, i), closings: "" };
      i = b > 0 ? b : i + 1;
    } else if (c === 91) {
      hooks.push(i);
      i++;
    } else if (c === 93) {
      const opening = hooks.pop();
      if (t.charCodeAt(i + 1) !== 40) {
        i++;
        continue;
      }
      const f = closeDestination(t, i + 2, credit);
      if (f >= 0) {
        i = f;
        continue;
      }
      if (opening !== undefined) {
        const rest = t.slice(i + 2);
        if (rest.length <= DESTINATION_LIMIT && !rest.includes(")") && UNFINISHED_DESTINATION.test(rest)) {
          const start = opening > 0 && t.charCodeAt(opening - 1) === 33 ? opening - 1 : opening;
          return { cut: t.slice(0, start) + t.slice(opening + 1, i), closings: "" };
        }
      }
      i += 2;
    } else if (c === 104 || c === 72 || c === 119 || c === 87 || c === 102 || c === 70) {
      const u = urlEnd(t, i);
      i = u > 0 ? u : i + 1;
    } else i++;
  }
  if (code >= 0) {
    if (t.charCodeAt(n - 1) === 96) {
      let k = n;
      while (k > 0 && t.charCodeAt(k - 1) === 96) k--;
      return { cut: t.slice(0, k), closings: "" };
    }
  } else {
    const last = hooks[hooks.length - 1];
    if (last === n - 1) {
      const start = n >= 2 && t.charCodeAt(n - 2) === 33 ? n - 2 : n - 1;
      const av = charBefore(t, start);
      if (av === "" || BLANK.test(av) || (PUNCTUATION.test(av) && av !== "]" && av !== ")"))
        return { cut: t.slice(0, start), closings: "" };
    }
  }
  handle(delims);
  let closings = "";
  const seen = new Map<number, Delimiter>();
  for (let k = delims.length - 1; k >= 0; k--) {
    const d = delims[k];
    if (!d?.active || !d.opens || d.rest === 0 || d.word || id(t, d)) continue;
    const duplicate = seen.get(d.char * 8 + d.rest);
    if (duplicate?.punct) return { cut: null, closings: "" };
    seen.set(d.char * 8 + d.rest, d);
    closings += String.fromCharCode(d.char).repeat(d.rest);
  }
  if (code >= 0) closings = "`".repeat(longCode) + closings;
  if (code < 0 && closings.startsWith("~") && t.charCodeAt(n - 1) === 126) {
    let k = n;
    while (k > 0 && t.charCodeAt(k - 1) === 126) k--;
    return { cut: t.slice(0, k), closings: "" };
  }
  if (code < 0) {
    const d = delims[delims.length - 1];
    if (d && d.end === n && d.rest === d.orig && !d.word && (d.orig >= 2 || closings !== ""))
      return { cut: t.slice(0, d.pos), closings: "" };
  }
  if (trailingBackslash && closings !== "") return { cut: t.slice(0, n - 1), closings: "" };
  return { cut: null, closings };
}

/** An opening `_` followed by a word that itself contains a `_` is an identifier, not emphasis. */
function id(t: string, d: Delimiter): boolean {
  if (d.char !== 95) return false;
  for (let k = d.end; k < t.length; k++) {
    const c = t.charCodeAt(k);
    if (c <= 32) return false;
    if (c === 95 && (isLetter(t.charCodeAt(k + 1)) || isDigit(t.charCodeAt(k + 1)))) return true;
  }
  return false;
}

/** Matching of emphasis delimiters (CommonMark algorithm): openers without a closer stay active. */
function handle(d: Delimiter[]): void {
  const m = d.length;
  if (m < 2) return;
  const prev = new Int32Array(m);
  for (let k = 0; k < m; k++) prev[k] = k - 1;
  const bottom = new Int32Array(18).fill(-1);
  for (let ci = 0; ci < m; ci++) {
    const f = d[ci];
    if (!f?.closed) continue;
    const type = f.char === 42 ? 0 : f.char === 95 ? 1 : 2;
    const key = type * 6 + (f.opens ? 3 : 0) + (f.orig % 3);
    while (f.rest > 0) {
      let found = -1;
      for (let oi = prev[ci] ?? -1; oi > (bottom[key] ?? -1); oi = prev[oi] ?? -1) {
        const o = d[oi];
        if (!o?.active || !o.opens || o.char !== f.char || o.rest === 0) continue;
        const sum = (o.orig + f.orig) % 3 === 0 && (o.orig % 3 !== 0 || f.orig % 3 !== 0);
        if ((o.closed || f.opens) && sum) continue;
        found = oi;
        break;
      }
      if (found < 0) {
        bottom[key] = prev[ci] ?? -1;
        if (!f.opens) f.active = false;
        break;
      }
      const o = d[found];
      if (!o) break;
      const usage = f.char === 126 || (f.rest >= 2 && o.rest >= 2) ? 2 : 1;
      for (let k = prev[ci] ?? -1; k > found; k = prev[k] ?? -1) {
        const e = d[k];
        if (e) e.active = false;
      }
      o.rest -= usage;
      f.rest -= usage;
      prev[ci] = o.rest > 0 ? found : (prev[found] ?? -1);
      if (o.rest === 0) o.active = false;
    }
    if (f.rest === 0) f.active = false;
  }
}
