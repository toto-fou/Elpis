// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/highlighting.ts — deferred highlighting of code blocks: one block per idle time slice, visible blocks first, bounded language detection, language + text cache, selection kept. */
import { ensureVendor } from "../../../platform/vendor.ts";
import { log } from "../../../platform/log";

export interface Highlighter {
  getLanguage(name: string): unknown;
  highlight(code: string, options: { language: string }): { value: string };
  highlightAuto(code: string, subset?: readonly string[]): { value: string };
}

interface Deadline {
  timeRemaining(): number;
}

/** Languages tried for a block with no known language: the most common in replies (scripts, data, web, SQL, patches), taken from the 36 of the shipped distribution. */
export const AUTO_LANGUAGES: readonly string[] = [
  "bash",
  "json",
  "python",
  "javascript",
  "typescript",
  "xml",
  "yaml",
  "sql",
  "css",
  "diff",
  "ini",
  "java",
];
/** Beyond this size, a block with no known language stays plain text. */
export const AUTO_MAX = 4000;
/** Beyond this size, no block is highlighted: the idle time slice must not become a long task. */
export const TEXT_MAX = 100_000;

const ATTRIBUTE_DONE = "data-hl";
const SELECTOR = ".code-wrapper > pre.custom-style-applied > code:not([" + ATTRIBUTE_DONE + "])";
const CACHE_MAX = 150;
const HTML_MAX = 120_000;
const DELAY_MAX = 1000;
const MARGIN_MS = 3;
const file = new Set<HTMLElement>();
const cache = new Map<string, string | null>();
const warmed = new Set<string>();
let program = false;
let ordered = true;
let loading = false;
let plannedSweep = false;

function highlighter(): Highlighter | undefined {
  return (window as unknown as { hljs?: Highlighter }).hljs;
}

function languageOf(code: Element): string {
  const classe = Array.from(code.classList).find((c) => c.startsWith("language-"));
  return classe ? classe.slice(9).toLowerCase() : "";
}

function keyOf(lang: string, text: string): string {
  return lang + "\0" + text;
}

function keep(key: string, html: string | null): void {
  if (html !== null && html.length > HTML_MAX) return;
  if (cache.size >= CACHE_MAX) {
    const previous = cache.keys().next().value;
    if (previous !== undefined) cache.delete(previous);
  }
  cache.set(key, html);
}

/** Highlighted HTML of a text, or null to leave it as plain text (unknown language and block too long, highlighter error). */
function highlightedHtml(hl: Highlighter, lang: string, text: string): string | null {
  const key = keyOf(lang, text);
  if (cache.has(key)) {
    const known = cache.get(key) ?? null;
    cache.delete(key);
    cache.set(key, known);
    return known;
  }
  let html: string | null = null;
  try {
    if (lang && hl.getLanguage(lang)) html = hl.highlight(text, { language: lang }).value;
    else if (text.length <= AUTO_MAX) html = hl.highlightAuto(text, AUTO_LANGUAGES).value;
  } catch {
    html = null;
  }
  keep(key, html);
  return html;
}

/** Edge of the selection: its node and offset, and if it is in the block, its position in the block's text. */
interface Edge {
  node: Node;
  offset: number;
  inside: number | null;
}

/** Edges of the selection that touch `code`, or null. */
function selectionIn(code: HTMLElement): [Edge, Edge] | null {
  const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
  if (!sel || !sel.rangeCount || !sel.anchorNode || !sel.focusNode) return null;
  const edge = (node: Node, offset: number): Edge => {
    if (!code.contains(node)) return { node, offset, inside: null };
    const r = document.createRange();
    r.selectNodeContents(code);
    r.setEnd(node, offset);
    return { node, offset, inside: r.toString().length };
  };
  const a = edge(sel.anchorNode, sel.anchorOffset);
  const f = edge(sel.focusNode, sel.focusOffset);
  return a.inside === null && f.inside === null ? null : [a, f];
}

/** Text node and offset of character `n` of the text of `root`. */
function point(root: Node, n: number): [Node, number] {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const l = (t as Text).length;
    if (n <= l) return [t, n];
    n -= l;
  }
  return [root, root.childNodes.length];
}

// The block's text does not change: the selection that touched it is set back on the same characters.
function resetSelection(code: HTMLElement, [a, f]: [Edge, Edge]): void {
  const [an, ao] = a.inside === null ? [a.node, a.offset] : point(code, a.inside);
  const [fn, fo] = f.inside === null ? [f.node, f.offset] : point(code, f.inside);
  try {
    window.getSelection()?.setBaseAndExtent(an, ao, fn, fo);
  } catch (err) {
    log.debug("[chat] selection restore skipped", err);
  }
}

function highlightBlock(code: HTMLElement, hl: Highlighter): void {
  if (!code.isConnected || code.hasAttribute(ATTRIBUTE_DONE) || code.querySelector("mark")) return;
  const text = code.textContent ?? "";
  const html = text && text.length <= TEXT_MAX ? highlightedHtml(hl, languageOf(code), text) : null;
  code.setAttribute(ATTRIBUTE_DONE, "1");
  if (html === null) return;
  const caret = code.querySelector(".elpis-stream-caret");
  const selection = selectionIn(code);
  code.innerHTML = html;
  if (caret) code.appendChild(caret);
  if (selection) resetSelection(code, selection);
}

/** Puts the blocks shown on screen at the head of the queue, then the others in document order; drops detached blocks. */
function order(): void {
  ordered = true;
  const height = window.innerHeight;
  const visible: HTMLElement[] = [];
  const others: HTMLElement[] = [];
  for (const code of file) {
    if (!code.isConnected) continue;
    const r = file.size > 1 ? code.getBoundingClientRect() : null;
    (r && r.bottom > 0 && r.top < height ? visible : others).push(code);
  }
  file.clear();
  for (const code of [...visible, ...others]) file.add(code);
}

function load(): void {
  if (loading) return;
  loading = true;
  ensureVendor("highlight").then(
    () => {
      loading = false;
      if (highlighter()) programmer();
      else file.clear();
    },
    () => {
      loading = false;
      file.clear();
    },
  );
}

/** Language whose grammar is not compiled yet and that this block needs: compiling it in its own work unit avoids a long task. */
function coldLanguage(hl: Highlighter, code: HTMLElement): string | null {
  if (!code.isConnected || code.hasAttribute(ATTRIBUTE_DONE) || code.querySelector("mark")) return null;
  const text = code.textContent ?? "";
  const lang = languageOf(code);
  if (!text || text.length > TEXT_MAX || cache.has(keyOf(lang, text))) return null;
  const possible = lang && hl.getLanguage(lang) ? [lang] : text.length <= AUTO_MAX ? AUTO_LANGUAGES : [];
  return possible.find((l) => !warmed.has(l) && hl.getLanguage(l)) ?? null;
}

function warm(hl: Highlighter, lang: string): void {
  warmed.add(lang);
  try {
    hl.highlight("", { language: lang });
  } catch (err) {
    log.debug("[chat] grammar warm-up failed", err);
  }
}

function slice(deadline: Deadline): void {
  program = false;
  if (typeof window === "undefined") return;
  const hl = highlighter();
  if (!hl) {
    if (file.size) load();
    return;
  }
  if (!ordered) order();
  let unites = 0;
  while (file.size && (unites === 0 || deadline.timeRemaining() >= MARGIN_MS)) {
    const code = file.values().next().value as HTMLElement;
    const cold = coldLanguage(hl, code);
    if (cold) warm(hl, cold);
    else {
      file.delete(code);
      highlightBlock(code, hl);
    }
    unites++;
  }
  if (file.size) programmer();
}

function programmer(): void {
  if (program) return;
  program = true;
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(slice, { timeout: DELAY_MAX });
    return;
  }
  const start = performance.now();
  setTimeout(() => slice({ timeRemaining: () => 8 - (performance.now() - start) }), 16);
}

/** Queues the highlighting of the ordinary code blocks of `root` not yet highlighted; it runs after display, off the render path. */
export function scheduleHighlighting(root: ParentNode): void {
  const before = file.size;
  for (const code of root.querySelectorAll<HTMLElement>(SELECTOR)) file.add(code);
  if (file.size === before) return;
  ordered = false;
  programmer();
}

/** Schedules the highlighting of all the page's blocks, once the HTML is set: for views whose render does not go through a chat component. */
export function scheduleSweep(): void {
  if (plannedSweep) return;
  plannedSweep = true;
  const sweep = (): void => {
    plannedSweep = false;
    if (typeof document !== "undefined") scheduleHighlighting(document);
  };
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(sweep, { timeout: 300 });
  else setTimeout(sweep, 50);
}
