// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/markdown.ts — chat Markdown engine: final render with an LRU cache, incremental per-block render during the stream. */
import { escapeHtml, parsePath, stripWorkPrefix } from "../../../utils/pure-utils.ts";
import { repairBlockEnd } from "./block-end.ts";
import { copyState, createStream, emptyState, prepareText } from "./stream-blocks.ts";
import type { BlockStreamState, MarkedToken, Links, MarkedLexer } from "./stream-blocks.ts";
import { isPlainBlock, wrapCodeBlocks, wrapBlock } from "./code-blocks.ts";
import { activeLanguage, t } from "../../../platform/i18n.ts";
import { log } from "../../../platform/log";

interface CodeToken {
  text?: string;
  lang?: string;
}

/** Subset of `marked` used: synchronous `parse`, `use` for the render and the sanitising hook, lexer and parser for the block render. */
export interface Parser {
  parse(md: string): string | Promise<string>;
  use(extension: Readonly<Record<string, unknown>>): unknown;
  Renderer: new () => Record<string, unknown>;
  Lexer: new () => MarkedLexer;
  Parser: { parse(tokens: readonly MarkedToken[]): string };
}

interface EngineDeps {
  parser: Parser | undefined;
  /** Explicit sanitiser: marked's hook does not run when the parser is called alone. */
  purifier: (html: unknown) => string;
}

export interface StreamResult {
  state: BlockStreamState;
  /** HTML of the active block, without caret. */
  activeHtml: string;
}

const CACHE_MAX = 300;
const CACHE_BLOCKS_MAX = 600;
const PROSE_MAX = 12000;
const CARET = '<span class="elpis-stream-caret" aria-hidden="true"></span>';
const FILE = /---\s*FILE:\s*(.+?)\s*---\r?\n[\s\S]*?---\s*END FILE\s*---/g;

function escapeStream(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
}

const OPENS_FENCE = /^(?:[ \t]*\n)*[ ]{0,3}(?:`{3}|~{3})/;
const BARE_DIGITS = /\n[ \t]*\d{1,3}$/;
const PARTIAL_FENCE: Readonly<Record<string, RegExp>> = {
  "`": /(^|\n)[ \t]*`{1,2}$/,
  "~": /(^|\n)[ \t]*~{1,2}$/,
};
const FENCE_LINE = /^(`{3,}|~{3,})/;
const CLOSINGS =
  /<\/(?:p|li|h[1-6]|td|th|blockquote|pre)>(?:\s*<\/(?:ul|ol|li|table|thead|tbody|tr|td|th|blockquote|div)>)*$/i;
const QUEUE_CARET = 4096;
const CHUNKS_MAX = 200;
const CHUNK_MIN = 2000;

/** Turns every raw HTML token, and the text marked leaves raw after a `<pre>`-like tag, into escaped text; a block keeps its paragraph, or in a tight list item its line break after text. */
function escapeRawHtml(node: unknown, tight = false, afterText = false): void {
  if (Array.isArray(node)) {
    node.forEach((n: unknown, k) =>
      escapeRawHtml(n, tight, (node[k - 1] as { type?: unknown } | undefined)?.type === "text"),
    );
    return;
  }
  if (!node || typeof node !== "object") return;
  const token = node as Record<string, unknown>;
  if (token["type"] === "html") {
    const raw = typeof token["raw"] === "string" ? token["raw"] : "";
    const block = token["block"] === true;
    const text = { type: "text", raw, text: block && tight && afterText ? "\n" + raw : raw, escaped: false };
    for (const k of Object.keys(token)) delete token[k];
    Object.assign(token, block && !tight ? { type: "paragraph", raw, text: raw, tokens: [text] } : text);
    return;
  }
  if (token["type"] === "text" && token["escaped"] === true) token["escaped"] = false;
  const inTightItem = token["type"] === "list_item" && token["loose"] !== true;
  for (const v of Object.values(token)) if (v && typeof v === "object") escapeRawHtml(v, inTightItem);
}

function opensFence(md: string): boolean {
  return OPENS_FENCE.test(md);
}

/** Inserts the stream caret before the deepest text-level close of the last block; only the end of the HTML is read. */
export function injectCaret(html: string): string {
  if (!html) return html;
  const s = html.trimEnd();
  let i = -1;
  if (s.endsWith("</code></pre>")) i = s.length - 13;
  else if (s.endsWith("</code></pre></div>")) i = s.length - 19;
  else {
    const start = Math.max(0, s.length - QUEUE_CARET);
    const m = CLOSINGS.exec(start ? s.slice(start) : s);
    if (m) i = start + m.index;
  }
  return i >= 0 ? s.slice(0, i) + CARET + s.slice(i) : s + CARET;
}

/** Body of a fence in progress without a complete or partial close nor a final line break; only its last two lines are read. */
function fenceBody(body: string, char: string): string {
  let e = body.length;
  while (e > 0 && /\s/.test(body.charAt(e - 1))) e--;
  const last = body.lastIndexOf("\n", e - 1);
  const w = last <= 0 ? 0 : Math.max(0, body.lastIndexOf("\n", last - 1));
  const queue = (w ? body.slice(w) : body)
    .replace(/\n?(`{3,}|~{3,})\s*$/, "")
    .replace(PARTIAL_FENCE[char] ?? PARTIAL_FENCE["`"]!, "$1")
    .replace(/\n$/, "");
  return w ? body.slice(0, w) + queue : queue;
}

/** Offsets of the lines that follow a blank line outside a fence: cuts of an active block too long to render in one go. */
function proseCuts(md: string): number[] {
  const cuts: number[] = [];
  let char = "";
  let n = 0;
  let empty = false;
  for (let i = 0; i < md.length;) {
    const nl = md.indexOf("\n", i);
    if (nl === -1) break;
    const line = md.slice(i, nl).trim();
    const m = FENCE_LINE.exec(line);
    if (char) {
      if (m?.[1] && m[1].charAt(0) === char && m[1].length >= n && m[1].length === line.length) char = "";
    } else if (!line) empty = true;
    else {
      if (empty) cuts.push(i);
      empty = false;
      if (m?.[1] && !(m[1].charAt(0) === "`" && line.indexOf("`", m[1].length) !== -1)) {
        char = m[1].charAt(0);
        n = m[1].length;
      }
    }
    i = nl + 1;
  }
  return cuts;
}

/** Configures the shared `marked` render: code always escaped (highlighting comes after), clickable paths, sanitising of all output. */
export function configureParser(parser: Parser, purifier: (html: unknown) => string): void {
  const renderer = new parser.Renderer();
  renderer.code = (token: string | CodeToken, language?: string): string => {
    const text = typeof token === "string" ? token : (token.text ?? "");
    const raw = (typeof token === "string" ? language : token.lang) ?? "";
    const lang = /\S*/.exec(raw)?.[0] ?? "";
    return `<pre><code class="hljs${lang ? " language-" + escapeHtml(lang) : ""}">${escapeHtml(text)}</code></pre>\n`;
  };
  renderer.codespan = (token: string | CodeToken): string => {
    const raw = typeof token === "string" ? token : (token.text ?? "");
    // Displayed path without /work, the written one kept for the click; /work alone stays as is (nothing to open).
    if (!parsePath(raw)?.path) return `<code>${escapeHtml(raw)}</code>`;
    const written = raw.trim();
    const shown = stripWorkPrefix(written);
    const source = shown === written ? "" : ` data-chemin="${escapeHtml(written)}"`;
    return `<code class="elpis-path-link"${source} title="${t("chat:render.open_in_editor")}">${escapeHtml(shown)}</code>`;
  };
  parser.use({ renderer, hooks: { postprocess: (html: string) => purifier(html) } });
}

export interface MarkdownEngine {
  /** `literalHtml`: raw HTML of the text is shown as text (user messages), never interpreted. */
  renderMarkdown(text: string | null | undefined, literalHtml?: boolean): string;
  renderMarkdownHighlight(
    text: string | null | undefined,
    query: string | null | undefined,
    literalHtml?: boolean,
  ): string;
  /** Highlights the query in already rendered HTML (blocks of a message that kept its blocks). */
  highlightHtml(html: string, query: string | null | undefined): string;
  renderStreamingActive(md: string, links?: Links): string;
  renderMarkdownLive(text: string | null | undefined): string;
  /** Advances the split of a text in stream; the state is resumed if `text` does not extend the text it rests on. */
  advanceStream(text: string, state: BlockStreamState | null): StreamResult;
  /** Also freezes the active block; `null` if the text cannot keep its blocks (attachments, empty text). */
  finishStream(text: string, state: BlockStreamState | null): StreamResult | null;
  injectCaret: typeof injectCaret;
  clearMarkdownCache(): void;
  readonly cacheSize: number;
  readonly blockCacheSize: number;
}

interface Lru {
  read(key: string): string | undefined;
  write(key: string, v: string): string;
  clear(): void;
  readonly size: number;
}

/** The rendered HTML holds interface texts (buttons, labels): each language keeps its own entries. */
const inLanguage = (key: string): string => `${activeLanguage.value}\u0000${key}`;

function createLru(max: number): Lru {
  const cache = new Map<string, string>();
  return {
    read(raw) {
      const key = inLanguage(raw);
      const v = cache.get(key);
      if (v === undefined) return undefined;
      cache.delete(key);
      cache.set(key, v);
      return v;
    },
    write(raw, v) {
      const key = inLanguage(raw);
      if (cache.size >= max) {
        const first = cache.keys().next().value;
        if (first !== undefined) cache.delete(first);
      }
      cache.set(key, v);
      return v;
    },
    clear: () => cache.clear(),
    get size() {
      return cache.size;
    },
  };
}

/** The page's single engine: its caches (whole messages, blocks per source) are shared by the legacy app and the components. */
export function createMarkdownEngine(dep: EngineDeps): MarkdownEngine {
  const messages = createLru(CACHE_MAX);
  const literalMessages = createLru(CACHE_MAX);
  const blocksCache = createLru(CACHE_BLOCKS_MAX);
  const chunks = createLru(CHUNKS_MAX);
  let memoSrc = "";
  let memoHtml = "";

  function parse(md: string): string | null {
    const a = dep.parser;
    if (!a) return null;
    const html = a.parse(md);
    return typeof html === "string" ? wrapCodeBlocks(html) : null;
  }

  function parseLiteral(md: string): string | null {
    const a = dep.parser;
    if (!a) return null;
    const tokens = new a.Lexer().lex(md);
    escapeRawHtml(tokens);
    return renderTokens(tokens);
  }

  // marked's parser called alone: the sanitising hook does not run, so sanitising is explicit.
  function renderTokens(tokens: readonly MarkedToken[]): string {
    const a = dep.parser;
    if (!a) return "";
    return wrapCodeBlocks(dep.purifier(a.Parser.parse(tokens)));
  }

  const stream = dep.parser
    ? createStream({
        newLexer: () => new (dep.parser as Parser).Lexer(),
        render: renderTokens,
        readCache: (key) => blocksCache.read(key),
        writeCache: (key, html) => void blocksCache.write(key, html),
      })
    : null;

  // Prose of the active block: the reference links already seen are used; those of the active block are not kept.
  function renderProse(text: string, links: Links | undefined): string | null {
    const a = dep.parser;
    if (!a) return null;
    const lx = new a.Lexer();
    lx.tokens.links = Object.assign(Object.create(null) as Links, links);
    return renderTokens(lx.lex(text));
  }

  function renderMarkdown(text: string | null | undefined, literalHtml = false): string {
    if (!text) return "";
    const cache = literalHtml ? literalMessages : messages;
    const already = cache.read(text);
    if (already !== undefined) return already;
    try {
      const files = Array.from(text.matchAll(FILE), (m) => m[1] ?? "");
      // Trailing blanks kept as in the stream: the last line break decides the last line.
      const own = prepareText(text.replace(FILE, ""));
      let html = (literalHtml ? parseLiteral(own) : parse(own)) ?? escapeHtml(own);
      if (files.length > 0) {
        let head = '<div class="flex flex-wrap gap-2 mb-3">';
        for (const f of files) {
          head +=
            '<span class="flex items-center gap-1 bg-blue-50 text-blue-700 px-2.5 py-1 rounded-md border border-blue-200 text-xs font-bold shadow-sm"><i class="ph ph-paperclip"></i> ' +
            escapeHtml(f) +
            "</span>";
        }
        html = head + "</div>" + html;
      }
      return cache.write(text, html);
    } catch (err) {
      log.warnThrottled("markdown", "[chat] markdown render failed, text escaped", err);
      return escapeHtml(text);
    }
  }

  function highlightHtml(html: string, query: string | null | undefined): string {
    if (!query || query.length < 2) return html;
    const re = new RegExp("(" + query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "gi");
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const walk = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        for (let p = node.parentNode; p; p = p.parentNode) {
          const tag = (p as Element).tagName;
          if (tag === "SCRIPT" || tag === "STYLE" || tag === "MARK") return NodeFilter.FILTER_REJECT;
          const cl = (p as Element).classList;
          if (cl?.contains("code-header") || cl?.contains("copy-sticky")) return NodeFilter.FILTER_REJECT;
        }
        re.lastIndex = 0;
        return re.test(node.nodeValue ?? "") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    const touches: Node[] = [];
    for (let n = walk.nextNode(); n; n = walk.nextNode()) touches.push(n);
    for (const node of touches) {
      const s = node.nodeValue ?? "";
      const frag = document.createDocumentFragment();
      let end = 0;
      re.lastIndex = 0;
      for (let m = re.exec(s); m; m = re.exec(s)) {
        if (m.index > end) frag.appendChild(document.createTextNode(s.slice(end, m.index)));
        const mark = document.createElement("mark");
        mark.className = "elpis-search-hl rounded px-0.5";
        mark.textContent = m[0];
        frag.appendChild(mark);
        end = m.index + m[0].length;
        if (m.index === re.lastIndex) re.lastIndex++;
      }
      if (end < s.length) frag.appendChild(document.createTextNode(s.slice(end)));
      node.parentNode?.replaceChild(frag, node);
    }
    return tpl.innerHTML;
  }

  function renderMarkdownHighlight(
    text: string | null | undefined,
    query: string | null | undefined,
    literalHtml = false,
  ): string {
    return highlightHtml(renderMarkdown(text, literalHtml), query);
  }

  function escapeFenceBody(body: string): string {
    const cut = body.lastIndexOf("\n") + 1;
    const head = body.slice(0, cut);
    const headHtml =
      memoSrc && head.length >= memoSrc.length && head.startsWith(memoSrc)
        ? memoHtml + escapeStream(head.slice(memoSrc.length))
        : escapeStream(head);
    memoSrc = head;
    memoHtml = headHtml;
    return headHtml + escapeStream(body.slice(cut));
  }

  function renderStreamingActive(text: string, links?: Links): string {
    const md = text.replace(/^(?:[ \t]*\n)+/, "");
    if (!md) return "";
    if (opensFence(md)) {
      const lead = md.replace(/^\s+/, "");
      const nl = md.indexOf("\n");
      const opening = (nl === -1 ? lead : md.slice(0, nl)).trim();
      const lang = opening.replace(/^(`{3,}|~{3,})\s*/, "").split(/\s+/)[0] ?? "";
      // Neither a partial close nor a final line break: the block does not shrink when the fence closes.
      const body = fenceBody(nl === -1 ? "" : md.slice(nl + 1), lead.charAt(0));
      const cls = "hljs" + (lang ? " language-" + escapeStream(lang) : "");
      const html = escapeFenceBody(body);
      return isPlainBlock(lang.toLowerCase(), () => body)
        ? wrapBlock(lang, cls, html)
        : '<pre><code class="' + cls + '">' + html + "</code></pre>";
    }
    try {
      if (md.length > PROSE_MAX) return renderLargeActive(md, links);
      return renderProse(repairBlockEnd(md), links) ?? escapeStream(md);
    } catch (err) {
      log.warnThrottled("markdown", "[chat] markdown render failed, text escaped", err);
      return escapeStream(md);
    }
  }

  // Active block too long for a per-beat render: finished chunks (cut at blank lines outside fences, grouped to at least CHUNK_MIN characters) rendered once, last chunk rendered as an active block.
  function renderLargeActive(md: string, links: Links | undefined): string {
    const cuts = proseCuts(md);
    if (!cuts.length) return '<div style="white-space:pre-wrap">' + escapeStream(md) + "</div>";
    const sig = links ? JSON.stringify(links) : "";
    const last = cuts[cuts.length - 1];
    let html = "";
    let start = 0;
    for (const c of cuts) {
      if (c - start < CHUNK_MIN && c !== last) continue;
      const chunk = md.slice(start, c);
      const key = sig + "\u0000" + chunk;
      html +=
        chunks.read(key) ?? chunks.write(copyState(key), renderProse(chunk, links) ?? escapeStream(chunk));
      start = c;
    }
    return html + renderStreamingActive(md.slice(start), links);
  }

  function resume(t: string, state: BlockStreamState | null): BlockStreamState {
    return state && stream ? stream.resume(t, state) : (state ?? emptyState());
  }

  // Digits alone on the unfinished line of a block that has text before: possible start of a list number, held until what follows decides.
  function withoutBareNumber(active: string): string {
    const m = BARE_DIGITS.exec(active);
    return m && !opensFence(active) && active.slice(0, m.index).trim() ? active.slice(0, m.index) : active;
  }

  function advanceStream(text: string, state: BlockStreamState | null): StreamResult {
    const t = prepareText(text);
    const current = resume(t, state);
    if (!stream) return { state: current, activeHtml: escapeStream(t) };
    const r = stream.advance(t, current);
    const active = withoutBareNumber(r.active);
    return {
      state: { ...r.state, source: text },
      activeHtml: active.trim() ? renderStreamingActive(active, r.state.links) : "",
    };
  }

  function finishStream(text: string, state: BlockStreamState | null): StreamResult | null {
    const t = prepareText(text);
    if (!stream || !t.trim() || text.search(FILE) !== -1) return null;
    const r = stream.finish(t, resume(t, state));
    return { state: { ...r.state, source: text }, activeHtml: "" };
  }

  // Live render: the split of the last rendered text is resumed, only the new text is parsed.
  let direct: BlockStreamState | null = null;

  function renderMarkdownLive(text: string | null | undefined): string {
    if (!text) return "";
    const r = advanceStream(text, direct);
    direct = r.state;
    return r.state.blocks.map((b) => b.html).join("") + r.activeHtml;
  }

  return {
    renderMarkdown,
    renderMarkdownHighlight,
    highlightHtml,
    renderStreamingActive,
    renderMarkdownLive,
    advanceStream,
    finishStream,
    injectCaret,
    clearMarkdownCache: () => {
      messages.clear();
      literalMessages.clear();
      blocksCache.clear();
      chunks.clear();
      direct = null;
    },
    get cacheSize() {
      return messages.size;
    },
    get blockCacheSize() {
      return blocksCache.size;
    },
  };
}
