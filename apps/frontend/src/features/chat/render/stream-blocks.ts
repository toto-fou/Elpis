// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/stream-blocks.ts — splits a stream's text into blocks frozen by marked's lexer: same blocks as the full render, shared reference links, resume of a final text that differs from the streamed text. */

export type Links = Record<string, { href: string; title?: string | undefined }>;

export interface MarkedToken {
  type: string;
  raw: string;
}

/** Subset of marked's `Lexer` used: the links table is set before parsing and shared between calls. */
export interface MarkedLexer {
  tokens: { links: Links };
  lex(src: string): MarkedToken[];
}

export interface StreamBlock {
  i: number;
  html: string;
  /** Source text of the block, up to the start of the next block; standalone copy, which does not retain the beat's text. */
  src: string;
  /** Offset of the first character of the next block. */
  end: number;
  /** Offset up to which the text decides the block: the first two lines of the next block; infinite for the last block of a finished text. */
  lim: number;
}

/** Split state of a text: frozen blocks, offset of the first unfrozen character, reference links seen, size of the parsed region, texts (prepared, then as received) it rests on. */
export interface BlockStreamState {
  blocks: readonly StreamBlock[];
  pos: number;
  links: Links;
  lexer: number;
  /** End of the complete lines already parsed since `pos` without a block freezing: without one more line, the parse does not change. */
  horizon: number;
  /** Start of the first line not yet read of the fence opened at `pos` (0: since its opening). */
  fenceSeen: number;
  /** Finished text: its last block was frozen without knowing what follows; a longer text re-splits it. */
  finished: boolean;
  text: string;
  source: string;
}

interface StreamDeps {
  newLexer(): MarkedLexer;
  /** Full render of a run of tokens: parser, sanitising and code decoration. */
  render(tokens: readonly MarkedToken[]): string;
  readCache(key: string): string | undefined;
  writeCache(key: string, html: string): void;
}

interface Advanced {
  state: BlockStreamState;
  /** Text of the active block: from the last unfrozen token to the end of the text, unfinished line included. */
  active: string;
}

const TURNS_MAX = 500;
const PARSE_MAX = 36000;
const PARSE_GROWTH = 1.2;
const GROUP_HTML_MAX = 8000;
const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HTML_TAG = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)(?:"[^"]*"|'[^']*'|[^'">])*?(\/?)>/g;
const EMPTY_TAGS = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
const OPTIONAL_END = new Set(
  "p li dt dd tr td th thead tbody tfoot option optgroup colgroup caption rt rp".split(" "),
);
const DEF_LINE = /^ {0,3}\[((?!\s*\])(?:\\.|[^[\]\\])+)\]:/;
const DEF_WITHOUT_ADDRESS = /^ {0,3}\[((?!\s*\])(?:\\.|[^[\]\\])+)\]:[ \t]*\n?$/;
// Lines that end the content of an underlined heading (`lheading` in marked, GFM version).
const TITLE_CUT =
  /^(?:[ \t]*$|(?:[*+-]|\d{1,9}[.)]) | {4}| {0,3}\t| {0,3}(?:`{3,}|~{3,})| {0,3}>| {0,3}#{1,6}| {0,3}<[^\n>]+>$| {0,3}\|?(?:[:\- ]*\|)+[:\- ]*$)/;
const NONE: ReadonlySet<string> = new Set();

/** Text as the full render reads it: line breaks normalised, leading blanks removed (stable from one call to the next during the stream). */
export function prepareText(text: string): string {
  const s = text.indexOf("\r") === -1 ? text : text.replace(/\r\n?/g, "\n");
  return s.replace(/^\s+/, "");
}

/** Standalone copy of a string: a substring keeps alive the whole text it is taken from. */
export function copyState(s: string): string {
  return (" " + s).slice(1);
}

export function emptyState(): BlockStreamState {
  return {
    blocks: [],
    pos: 0,
    links: Object.create(null) as Links,
    lexer: 0,
    horizon: 0,
    fenceSeen: 0,
    finished: false,
    text: "",
    source: "",
  };
}

function linkCount(links: Links): number {
  let n = 0;
  for (const _ in links) n++;
  return n;
}

function copyLinks(links: Links): Links {
  return Object.assign(Object.create(null) as Links, links);
}

/** Label of a reference link as marked files it in its table. */
function label(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, " ");
}

/** Labels whose definition differs from one table to the other (added, removed or changed). */
function labelsChanged(a: Links, b: Links): string[] {
  const changed: string[] = [];
  for (const k in a) if (b[k]?.href !== a[k]?.href || b[k]?.title !== a[k]?.title) changed.push(k);
  for (const k in b) if (!(k in a)) changed.push(k);
  return changed;
}

/** True if the source may cite one of the labels (`[label]`, case and blanks normalised as marked does). */
function cite(src: string, labels: readonly string[]): boolean {
  if (!labels.length || !src.includes("[")) return false;
  const s = src.toLowerCase().replace(/\s+/g, " ");
  return labels.some((e) => s.includes("[" + e + "]"));
}

function blank(t: string, a: number, b: number): boolean {
  for (let i = a; i < b; i++) {
    const c = t.charCodeAt(i);
    if (c !== 32 && c !== 9) return false;
  }
  return true;
}

/** First offset after `p` that is not at the start of a complete blank line. */
function skipBlanks(t: string, p: number): number {
  while (p < t.length) {
    const nl = t.indexOf("\n", p);
    if (nl === -1 || !blank(t, p, nl)) return p;
    p = nl + 1;
  }
  return p;
}

function isClosing(t: string, a: number, b: number, char: string, n: number): boolean {
  let i = a;
  while (i < b && i - a < 3 && t.charCodeAt(i) === 32) i++;
  const start = i;
  while (i < b && t[i] === char) i++;
  return i - start >= n && blank(t, i, b);
}

interface Fence {
  closed: boolean;
  /** Offset of the line break that ends the closing line. */
  end: number;
  /** Start of the first line not yet read to the end. */
  seen: number;
}

/** Fence that opens the remaining text (blank lines aside): closed by a complete line, or still open; `null` otherwise. The closing is searched from `since`. */
export function readFence(t: string, pos: number, since = 0): Fence | null {
  let i = pos;
  while (i < t.length) {
    const nl = t.indexOf("\n", i);
    if (!blank(t, i, nl === -1 ? t.length : nl)) break;
    if (nl === -1) return null;
    i = nl + 1;
  }
  if (i >= t.length) return null;
  const nl1 = t.indexOf("\n", i);
  const opening = t.slice(i, nl1 === -1 ? t.length : nl1);
  const m = OPENING_FENCE.exec(opening);
  if (!m) return null;
  const mark = m[1] ?? "";
  const char = mark.charAt(0);
  if (char === "`" && opening.indexOf("`", m[0].length) !== -1) return null;
  let j = nl1 === -1 ? -1 : Math.max(nl1 + 1, since);
  while (j !== -1 && j < t.length) {
    const nl = t.indexOf("\n", j);
    if (nl === -1) break;
    if (isClosing(t, j, nl, char, mark.length)) return { closed: true, end: nl, seen: j };
    j = nl + 1;
  }
  return { closed: false, end: -1, seen: j === -1 ? 0 : j };
}

/** Updates the stack of HTML elements left open after a top-level HTML block (void tags, optional end tags and comments excluded; a close without an open is ignored). */
function pushHtml(raw: string, stack: string[]): void {
  HTML_TAG.lastIndex = 0;
  for (let m = HTML_TAG.exec(raw); m; m = HTML_TAG.exec(raw)) {
    const name = (m[2] ?? "").toLowerCase();
    if (!name || EMPTY_TAGS.has(name) || OPTIONAL_END.has(name) || m[3] === "/") continue;
    if (!m[1]) stack.push(name);
    else {
      const k = stack.lastIndexOf(name);
      if (k !== -1) stack.length = k;
    }
  }
}

interface Group {
  start: number;
  /** End of the last non-blank token of the group. */
  end: number;
  tokens: MarkedToken[];
  length: number;
}

/** Tokens grouped into blocks: an HTML block that leaves an element open keeps the tokens with it until its close, as the full render does. */
function groupTokens(tokens: readonly MarkedToken[], starts: readonly number[]): Group[] {
  const groups: Group[] = [];
  let open: Group | null = null;
  let stack: string[] = [];
  for (let k = 0; k < tokens.length; k++) {
    const j = tokens[k];
    if (!j) continue;
    if (j.type === "space") {
      open?.tokens.push(j);
      continue;
    }
    if (!open) {
      open = { start: starts[k] ?? 0, end: 0, tokens: [], length: 0 };
      groups.push(open);
      stack = [];
    }
    open.tokens.push(j);
    open.length += j.raw.length;
    open.end = (starts[k] ?? 0) + j.raw.length;
    if (j.type === "html") pushHtml(j.raw, stack);
    if (stack.length === 0 || open.length > GROUP_HTML_MAX) open = null;
  }
  return groups;
}

/** True if the token starts at `k`: identical raw text, or identical first line (marked sometimes rewrites the rest of a quote's raw text without changing its length). */
function startsAt(t: string, raw: string, k: number): boolean {
  if (t.startsWith(raw, k)) return true;
  const nl = raw.indexOf("\n");
  return nl > 0 && t.startsWith(raw.slice(0, nl + 1), k);
}

/** Start offset of each token in `t`; link definitions, swallowed by the lexer, leave gaps that are skipped line by line. */
function tokenStarts(t: string, pos: number, end: number, tokens: readonly MarkedToken[]): number[] | null {
  const starts: number[] = [];
  let c = pos;
  for (const j of tokens) {
    let d = startsAt(t, j.raw, c) ? c : -1;
    for (let k = c; d === -1;) {
      const nl = t.indexOf("\n", k);
      if (nl === -1 || nl >= end) break;
      k = nl + 1;
      if (startsAt(t, j.raw, k)) d = k;
    }
    if (d === -1) d = t.indexOf(j.raw, c);
    if (d === -1 || d >= end) return null;
    starts.push(d);
    c = d + j.raw.length;
  }
  return starts;
}

/** End of the second line that starts at `start`, bounded by `end`. */
function twoLines(t: string, start: number, end: number): number {
  const l1 = t.indexOf("\n", start);
  if (l1 === -1 || l1 + 1 >= end) return end;
  const l2 = t.indexOf("\n", l1 + 1);
  return l2 === -1 || l2 + 1 >= end ? end : l2 + 1;
}

/** End of the first line that stops an upcoming underline from turning a paragraph, with the lines that follow it, into a heading (marked); -1 if none before `end`. */
function titleCutEnd(t: string, paraEnd: number, end: number): number {
  let nl = t.indexOf("\n", Math.max(0, paraEnd - 1));
  while (nl !== -1 && nl + 1 < end) {
    const start = nl + 1;
    nl = t.indexOf("\n", start);
    if (nl === -1 || nl >= end) return -1;
    if (TITLE_CUT.test(t.slice(start, nl))) return nl + 1;
  }
  return -1;
}

/** Label of the definition the rest may still complete into a heading: on the last complete line of `[start, end)`, or on the one before it when its address is on the last. */
function provisional(t: string, start: number, end: number): ReadonlySet<string> {
  const dl = Math.max(start, t.lastIndexOf("\n", end - 2) + 1);
  const m = DEF_LINE.exec(t.slice(dl, end));
  if (m?.[1]) return new Set([label(m[1])]);
  if (dl <= start || !t.slice(dl, end).trim()) return NONE;
  const m2 = DEF_WITHOUT_ADDRESS.exec(t.slice(Math.max(start, t.lastIndexOf("\n", dl - 2) + 1), dl));
  return m2?.[1] ? new Set([label(m2[1])]) : NONE;
}

/** Registers in the shared table, as standalone copies, the new definitions of `tmp` except the provisional ones; returns their labels. */
function commit(tmp: Links, links: Links, kept: ReadonlySet<string>): string[] {
  const added: string[] = [];
  for (const k in tmp) {
    const v = tmp[k];
    if (!v || k in links || kept.has(k)) continue;
    links[k] = { href: copyState(v.href), title: v.title === undefined ? undefined : copyState(v.title) };
    added.push(k);
  }
  return added;
}

interface Region {
  resumeAt: number;
  /** Labels registered in the shared table by this region. */
  added: string[];
}

export function createStream(dep: StreamDeps) {
  function lexer(src: string, links: Links): MarkedToken[] {
    const lx = dep.newLexer();
    lx.tokens.links = links;
    // Link definitions are read into `links`; their `def` tokens (marked >= 16.2) would be empty blocks.
    return lx.lex(src).filter((j) => j.type !== "def");
  }

  // The per-source cache is valid only if the render does not depend on reference links.
  function htmlOf(src: string, tokens: readonly MarkedToken[], links: Links): string {
    const cachable = !src.includes("[") || linkCount(links) === 0;
    if (cachable) {
      const already = dep.readCache(src);
      if (already !== undefined) return already;
    }
    const html = dep.render(tokens);
    if (cachable) dep.writeCache(src, html);
    return html;
  }

  function block(
    t: string,
    i: number,
    start: number,
    end: number,
    lim: number,
    tokens: readonly MarkedToken[],
    links: Links,
  ): StreamBlock {
    const src = copyState(t.slice(start, end));
    return { i, html: htmlOf(src, tokens, links), src, end, lim };
  }

  /** Freezes the groups from `pos` to `end` (all, or all except the last one and a paragraph an underline may still change; with no group, only blank lines are passed); `null` if the token offsets are unreadable. */
  function freezeRegion(
    t: string,
    pos: number,
    end: number,
    links: Links,
    fresh: StreamBlock[],
    base: number,
    keepLast: boolean,
  ): Region | null {
    const tmp = copyLinks(links);
    const tokens = lexer(t.slice(pos, end), tmp);
    const starts = tokenStarts(t, pos, end, tokens);
    if (!starts) return null;
    const groups = groupTokens(tokens, starts);
    let nb = keepLast ? groups.length - 1 : groups.length;
    for (let g = 0; g < nb; g++) {
      const gr = groups[g];
      if (!gr) continue;
      const next = groups[g + 1]?.start;
      let lim = next === undefined ? Infinity : twoLines(t, next, end);
      if (gr.tokens.length === 1 && gr.tokens[0]?.type === "paragraph") {
        const cut = titleCutEnd(t, gr.end, end);
        if (cut === -1 && keepLast) {
          nb = g;
          break;
        }
        lim = cut === -1 ? Infinity : Math.max(lim, cut);
      }
      fresh.push(block(t, base + fresh.length, gr.start, next ?? end, lim, gr.tokens, tmp));
    }
    const rest = groups[Math.max(nb, 0)];
    const resumeAt =
      nb < groups.length && rest
        ? rest.start
        : groups.length || !keepLast
          ? end
          : Math.min(end, skipBlanks(t, pos));
    const kept = keepLast ? provisional(t, Math.max(resumeAt, pos), end) : NONE;
    return { resumeAt, added: commit(tmp, links, kept) };
  }

  /** Re-renders, with the links now known, the blocks of lower rank than `until` that cite one of the labels. */
  function reread(
    blocks: readonly StreamBlock[],
    until: number,
    links: Links,
    labels: readonly string[],
  ): readonly StreamBlock[] {
    let output: StreamBlock[] | null = null;
    for (let k = 0; k < until; k++) {
      const b = blocks[k];
      if (!b || !cite(b.src, labels)) continue;
      const html = dep.render(lexer(b.src, copyLinks(links)));
      if (html !== b.html) (output ??= blocks.slice())[k] = { ...b, html };
    }
    return output ?? blocks;
  }

  function advance(t: string, state: BlockStreamState): Advanced {
    const links = state.links;
    const added: StreamBlock[] = [];
    const needsReread: { until: number; labels: string[] }[] = [];
    let pos = state.pos;
    let lex = state.lexer;
    let horizon = state.horizon;
    let fenceSeen = state.fenceSeen;
    for (let turns = 0; pos < t.length && turns < TURNS_MAX; turns++) {
      const fence = readFence(t, pos, fenceSeen);
      if (fence) {
        if (!fence.closed) {
          fenceSeen = fence.seen;
          break;
        }
        const end = skipBlanks(t, fence.end + 1);
        const tokens = lexer(t.slice(pos, fence.end), copyLinks(links));
        added.push(block(t, state.blocks.length + added.length, pos, end, end, tokens, links));
        pos = end;
        fenceSeen = 0;
        horizon = 0;
        lex = 0;
        continue;
      }
      fenceSeen = 0;
      const nl = t.lastIndexOf("\n");
      if (nl < pos || nl + 1 === horizon) break;
      const size = nl + 1 - pos;
      if (size > PARSE_MAX && size < lex * PARSE_GROWTH) break;
      const before = state.blocks.length + added.length;
      const r = freezeRegion(t, pos, nl + 1, links, added, state.blocks.length, true);
      if (!r) break;
      if (r.added.length) needsReread.push({ until: before, labels: r.added });
      horizon = nl + 1;
      lex = nl + 1 - r.resumeAt;
      pos = r.resumeAt;
    }
    let blocks: readonly StreamBlock[] = added.length ? [...state.blocks, ...added] : state.blocks;
    for (const r of needsReread) blocks = reread(blocks, r.until, links, r.labels);
    return {
      state: {
        blocks,
        pos,
        links,
        lexer: lex,
        horizon,
        fenceSeen,
        finished: false,
        text: t,
        source: state.source,
      },
      active: t.slice(pos),
    };
  }

  /** End of the text: the active block is frozen with the others, the text is fully consumed. */
  function finish(t: string, state: BlockStreamState): Advanced {
    const current = advance(t, state).state;
    const links = current.links;
    const fresh: StreamBlock[] = [];
    const base = current.blocks.length;
    let added: string[] = [];
    if (t.slice(current.pos).trim() !== "") {
      const r = freezeRegion(t, current.pos, t.length, links, fresh, base, false);
      if (r) added = r.added;
      else {
        fresh.length = 0;
        const tmp = copyLinks(links);
        const tokens = lexer(t.slice(current.pos), tmp);
        fresh.push(block(t, base, current.pos, t.length, Infinity, tokens, tmp));
        added = commit(tmp, links, NONE);
      }
    }
    let blocks: readonly StreamBlock[] = fresh.length ? [...current.blocks, ...fresh] : current.blocks;
    if (added.length) blocks = reread(blocks, base, links, added);
    return {
      state: {
        blocks,
        pos: t.length,
        links,
        lexer: 0,
        horizon: 0,
        fenceSeen: 0,
        finished: true,
        text: t,
        source: state.source,
      },
      active: "",
    };
  }

  /** Resume on a text that does not extend the state's (or extends a finished text): the head blocks the common text decides are kept, the rest is re-split. */
  function resume(t: string, state: BlockStreamState): BlockStreamState {
    const previous = state.text;
    const extended = t.startsWith(previous);
    if (extended && !state.finished) return state;
    let common = previous.length;
    if (!extended) {
      common = 0;
      const max = Math.min(previous.length, t.length);
      while (common < max && previous.charCodeAt(common) === t.charCodeAt(common)) common++;
    }
    let n = 0;
    while (n < state.blocks.length && (state.blocks[n]?.lim ?? Infinity) <= common) n++;
    const kept = state.blocks.slice(0, n);
    // Table rebuilt over all the kept text: block sources and definitions lodged between two blocks.
    const read = Object.create(null) as Links;
    let prev = 0;
    for (const b of kept) {
      const start = b.end - b.src.length;
      if (start > prev && t.slice(prev, start).includes("[")) lexer(t.slice(prev, start), read);
      if (b.src.includes("[")) lexer(b.src, read);
      prev = b.end;
    }
    const links = Object.create(null) as Links;
    commit(read, links, NONE);
    const changed = labelsChanged(state.links, links);
    return {
      blocks: changed.length ? reread(kept, kept.length, links, changed) : kept,
      pos: n ? (kept[n - 1]?.end ?? 0) : 0,
      links,
      lexer: 0,
      horizon: 0,
      fenceSeen: 0,
      finished: false,
      text: t,
      source: state.source,
    };
  }

  return { advance, finish, resume };
}

/** Displayed blocks: the frozen blocks then, if it exists, the active block under the key of the next frozen block (its node becomes that of the frozen block). */
export function listBlocks<T extends { i: number; html: string }>(
  blocks: readonly T[],
  active: string,
): readonly { i: number; html: string }[] {
  return active ? [...blocks, { i: blocks.length, html: active }] : blocks;
}
